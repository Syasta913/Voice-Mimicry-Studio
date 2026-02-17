import React, { useState, useEffect, useRef, useCallback } from 'react';
import { Mic, Play, Square, Volume2, Settings, Radio, Monitor, RefreshCw, Save, Activity, Upload, AlertCircle } from 'lucide-react';

/**
 * Voice Mimicry Studio
 * A comprehensive voice analysis tool for training and imitation.
 */

// --- Utility: Frequency to Note Conversion ---
const noteStrings = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];

function getNoteFromPitch(frequency) {
  const noteNum = 12 * (Math.log(frequency / 440) / Math.log(2));
  return Math.round(noteNum) + 69;
}

function frequencyToNote(frequency) {
  if (!frequency || frequency < 20) return { note: "--", cents: 0 };
  const noteNum = getNoteFromPitch(frequency);
  const noteName = noteStrings[noteNum % 12];
  const octave = Math.floor(noteNum / 12) - 1;
  return { note: `${noteName}${octave}`, cents: 0 }; // Simplified cents for this demo
}

// --- Utility: Auto-correlation for Pitch Detection ---
function autoCorrelate(buffer, sampleRate) {
  let SIZE = buffer.length;
  let rms = 0;
  for (let i = 0; i < SIZE; i++) {
    const val = buffer[i];
    rms += val * val;
  }
  rms = Math.sqrt(rms / SIZE);

  if (rms < 0.01) return -1; // Not enough signal

  let r1 = 0, r2 = SIZE - 1, thres = 0.2;
  for (let i = 0; i < SIZE / 2; i++) {
    if (Math.abs(buffer[i]) < thres) { r1 = i; break; }
  }
  for (let i = 1; i < SIZE / 2; i++) {
    if (Math.abs(buffer[SIZE - i]) < thres) { r2 = SIZE - i; break; }
  }

  buffer = buffer.slice(r1, r2);
  SIZE = buffer.length;

  let c = new Array(SIZE).fill(0);
  for (let i = 0; i < SIZE; i++) {
    for (let j = 0; j < SIZE - i; j++) {
      c[i] = c[i] + buffer[j] * buffer[j + i];
    }
  }

  let d = 0; while (c[d] > c[d + 1]) d++;
  let maxval = -1, maxpos = -1;
  for (let i = d; i < SIZE; i++) {
    if (c[i] > maxval) {
      maxval = c[i];
      maxpos = i;
    }
  }
  let T0 = maxpos;

  return sampleRate / T0;
}


export default function VoiceMimicryApp() {
  // --- State ---
  const [audioContext, setAudioContext] = useState(null);
  const [inputDevices, setInputDevices] = useState([]);
  const [outputDevices, setOutputDevices] = useState([]);
  const [selectedMicId, setSelectedMicId] = useState('');
  const [selectedSpeakerId, setSelectedSpeakerId] = useState('');
  
  const [isMonitoring, setIsMonitoring] = useState(false); // Realtime hear-yourself
  const [isRecording, setIsRecording] = useState(false);   // Recording user
  const [isSystemRecording, setIsSystemRecording] = useState(false); // Recording system audio
  
  // Audio Processing Settings
  const [enableNoiseSuppression, setEnableNoiseSuppression] = useState(true);
  const [enableEchoCancellation, setEnableEchoCancellation] = useState(true);
  
  const [currentHz, setCurrentHz] = useState(0);
  const [currentNote, setCurrentNote] = useState("--");
  
  const [recordedAudioBlob, setRecordedAudioBlob] = useState(null);
  const [referenceAudioBlob, setReferenceAudioBlob] = useState(null); // System audio or Uploaded file
  
  const [isPlayingRecorded, setIsPlayingRecorded] = useState(false);
  const [isPlayingReference, setIsPlayingReference] = useState(false);

  // --- Refs ---
  const canvasRef = useRef(null);
  const analyserRef = useRef(null);
  const sourceRef = useRef(null);
  const streamRef = useRef(null);
  const requestRef = useRef(null);
  const mediaRecorderRef = useRef(null);
  const audioChunksRef = useRef([]);
  const audioPlayerRef = useRef(null); // For playing back user recording
  const referencePlayerRef = useRef(null); // For playing back system recording
  const fileInputRef = useRef(null); // For uploading reference audio

  // --- Initialization ---
  useEffect(() => {
    getDevices();
    // Permission listener for device changes
    navigator.mediaDevices.addEventListener('devicechange', getDevices);
    return () => {
      navigator.mediaDevices.removeEventListener('devicechange', getDevices);
      cancelAnimationFrame(requestRef.current);
      if (audioContext) audioContext.close();
    };
  }, []);

  const getDevices = async () => {
    try {
      // Prompt for permission first to get labels
      await navigator.mediaDevices.getUserMedia({ audio: true });
      const devices = await navigator.mediaDevices.enumerateDevices();
      
      const inputs = devices.filter(d => d.kind === 'audioinput');
      const outputs = devices.filter(d => d.kind === 'audiooutput');
      
      setInputDevices(inputs);
      setOutputDevices(outputs);
      
      if (inputs.length > 0 && !selectedMicId) setSelectedMicId(inputs[0].deviceId);
      if (outputs.length > 0 && !selectedSpeakerId) setSelectedSpeakerId(outputs[0].deviceId);
    } catch (err) {
      console.error("Error fetching devices:", err);
    }
  };

  // --- Audio Engine Setup ---
  const initAudioContext = async () => {
    if (audioContext) return audioContext;
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    setAudioContext(ctx);
    return ctx;
  };

  // --- Visualizer Loop ---
  const startVisualizer = useCallback((analyser, ctx) => {
    if (!analyser || !canvasRef.current) return;
    
    const canvas = canvasRef.current;
    const canvasCtx = canvas.getContext('2d');
    const bufferLength = analyser.fftSize;
    const dataArray = new Float32Array(bufferLength);
    const timeDomainArray = new Float32Array(bufferLength);

    const draw = () => {
      requestRef.current = requestAnimationFrame(draw);

      analyser.getFloatFrequencyData(dataArray);
      analyser.getFloatTimeDomainData(timeDomainArray);

      // 1. Detect Pitch
      const pitch = autoCorrelate(timeDomainArray, ctx.sampleRate);
      if (pitch !== -1 && pitch > 50 && pitch < 3000) {
        setCurrentHz(Math.round(pitch));
        setCurrentNote(frequencyToNote(pitch).note);
      } else {
        // Decay logic or hold
        // setCurrentHz(0); 
      }

      // 2. Draw Visuals
      const width = canvas.width;
      const height = canvas.height;

      // Clear with fade effect for trail
      canvasCtx.fillStyle = 'rgba(17, 24, 39, 0.3)';
      canvasCtx.fillRect(0, 0, width, height);

      // Draw Waveform
      canvasCtx.lineWidth = 2;
      canvasCtx.strokeStyle = '#3b82f6'; // Blue
      canvasCtx.beginPath();

      const sliceWidth = width * 1.0 / bufferLength;
      let x = 0;

      for (let i = 0; i < bufferLength; i++) {
        const v = timeDomainArray[i] * 5 + 1; // Amplify and shift
        const y = (v * height) / 2;

        if (i === 0) canvasCtx.moveTo(x, y);
        else canvasCtx.lineTo(x, y);

        x += sliceWidth;
      }
      canvasCtx.lineTo(canvas.width, canvas.height / 2);
      canvasCtx.stroke();

      // Draw Frequency Spectrum (Bars)
      const barWidth = (width / bufferLength) * 2.5;
      let barX = 0;
      for(let i = 0; i < bufferLength; i++) {
          const barHeight = (dataArray[i] + 140) * 2; // Shift dB range to visible pixels
          canvasCtx.fillStyle = `hsl(${i/bufferLength * 360}, 100%, 50%)`;
          canvasCtx.fillRect(barX, height - barHeight, barWidth, barHeight);
          barX += barWidth + 1;
      }
    };
    
    draw();
  }, []);

  // --- Features ---

  // 1. Monitor / Mic Input
  const toggleMonitor = async () => {
    if (isMonitoring) {
      // Stop
      if (streamRef.current) {
        streamRef.current.getTracks().forEach(track => track.stop());
      }
      setIsMonitoring(false);
      setIsRecording(false);
      cancelAnimationFrame(requestRef.current);
      setCurrentHz(0);
      setCurrentNote("--");
    } else {
      // Start
      const ctx = await initAudioContext();
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: { 
            deviceId: selectedMicId ? { exact: selectedMicId } : undefined,
            echoCancellation: enableEchoCancellation,
            noiseSuppression: enableNoiseSuppression,
            autoGainControl: true
          }
        });
        streamRef.current = stream;

        const source = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 2048;
        source.connect(analyser);
        
        // Loopback for monitoring (Hear yourself)
        analyser.connect(ctx.destination);
        
        // Handle Speaker Selection (if supported)
        if (ctx.destination.sinkId !== undefined && selectedSpeakerId) {
             // Note: setSinkId is experimental on AudioContext destination in some browsers
        }

        sourceRef.current = source;
        analyserRef.current = analyser;

        startVisualizer(analyser, ctx);
        setIsMonitoring(true);
      } catch (err) {
        console.error("Error accessing mic:", err);
        alert("マイクへのアクセスに失敗しました。");
      }
    }
  };

  // 2. Recording (Mic)
  const toggleRecording = () => {
    if (isRecording) {
      // Stop Recording
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        mediaRecorderRef.current.stop();
      }
      setIsRecording(false);
    } else {
      // Start Recording
      if (!streamRef.current) {
        alert("先にモニタリング（マイク入力）を開始してください。");
        return;
      }
      
      audioChunksRef.current = [];
      const mediaRecorder = new MediaRecorder(streamRef.current);
      
      mediaRecorder.ondataavailable = (event) => {
        if (event.data.size > 0) {
          audioChunksRef.current.push(event.data);
        }
      };
      
      mediaRecorder.onstop = () => {
        const audioBlob = new Blob(audioChunksRef.current, { type: 'audio/webm' });
        setRecordedAudioBlob(audioBlob);
      };

      mediaRecorder.start();
      setIsRecording(true);
    }
  };

  // 3. System Audio Capture (For Voice Mimicry Reference)
  const toggleSystemRecording = async () => {
    if (isSystemRecording) {
      // Stop
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        mediaRecorderRef.current.stop();
      }
      if (streamRef.current) {
        streamRef.current.getTracks().forEach(track => track.stop());
      }
      setIsSystemRecording(false);
      cancelAnimationFrame(requestRef.current);
    } else {
      // Start
      try {
        // Check if getDisplayMedia is supported
        if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) {
            throw new Error("getDisplayMedia is not supported in this environment");
        }

        // Get System Audio
        const stream = await navigator.mediaDevices.getDisplayMedia({
          video: true, // Required to get audio in getDisplayMedia
          audio: true
        });
        
        // We only care about audio, stop video track to save resources
        stream.getVideoTracks().forEach(track => track.stop());

        if (stream.getAudioTracks().length === 0) {
            alert("システム音声が共有されませんでした。「音声を共有」にチェックを入れてください。");
            return;
        }

        const ctx = await initAudioContext();
        streamRef.current = stream;
        
        const source = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 2048;
        source.connect(analyser);
        // Usually system audio is already heard, so we don't connect to destination to avoid echo
        // But for visualization we connect to analyser.

        sourceRef.current = source;
        analyserRef.current = analyser;
        startVisualizer(analyser, ctx);

        // Record it immediately
        audioChunksRef.current = [];
        const mediaRecorder = new MediaRecorder(stream);
        mediaRecorderRef.current = mediaRecorder;
        
        mediaRecorder.ondataavailable = (event) => {
            if (event.data.size > 0) audioChunksRef.current.push(event.data);
        };
        
        mediaRecorder.onstop = () => {
            const audioBlob = new Blob(audioChunksRef.current, { type: 'audio/webm' });
            setReferenceAudioBlob(audioBlob);
        };
        
        mediaRecorder.start();
        setIsSystemRecording(true);

      } catch (err) {
        console.error("Error capture system audio:", err);
        alert("この環境では画面共有（システム音声録音）が制限されています。\n\n代わりに「Load Audio File」ボタンを使用して、お手本の音声ファイルをアップロードしてください。");
      }
    }
  };

  // 4. File Upload Logic
  const handleFileUpload = (event) => {
    const file = event.target.files[0];
    if (file) {
      setReferenceAudioBlob(file);
      // If we are currently system recording, stop it
      if (isSystemRecording) {
        setIsSystemRecording(false);
        cancelAnimationFrame(requestRef.current);
        if (streamRef.current) streamRef.current.getTracks().forEach(track => track.stop());
      }
    }
  };

  const triggerFileUpload = () => {
    fileInputRef.current.click();
  };

  // 5. Playback Logic (with Output Selection)
  const playBlob = async (blob, isReference = false) => {
    if (!blob) return;
    
    // Stop any current visualization to visualize playback
    cancelAnimationFrame(requestRef.current);

    const audioUrl = URL.createObjectURL(blob);
    const audio = new Audio(audioUrl);
    
    // Set output device if supported
    if (selectedSpeakerId && typeof audio.setSinkId === 'function') {
      try {
        await audio.setSinkId(selectedSpeakerId);
      } catch(e) { console.warn("Speaker selection not supported", e); }
    }

    const ctx = await initAudioContext();
    
    // Try to create source. Note: CORS issues might appear with some external blobs if not handled, 
    // but local files/recording blobs work fine.
    try {
        const source = ctx.createMediaElementSource(audio);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 2048;
        
        source.connect(analyser);
        analyser.connect(ctx.destination);
        
        startVisualizer(analyser, ctx);
        
        if (isReference) {
          referencePlayerRef.current = audio;
          setIsPlayingReference(true);
          audio.onended = () => setIsPlayingReference(false);
        } else {
          audioPlayerRef.current = audio;
          setIsPlayingRecorded(true);
          audio.onended = () => setIsPlayingRecorded(false);
        }
    
        audio.play();
    } catch (e) {
        console.error("Audio playback error:", e);
        // Fallback for simple playback if Web Audio Context fails (e.g. format issues)
        audio.play();
    }
  };

  return (
    <div className="min-h-screen bg-slate-900 text-slate-100 font-sans selection:bg-blue-500 selection:text-white p-4 md:p-8">
      
      <header className="mb-8 flex flex-col md:flex-row justify-between items-center gap-4">
        <div>
            <h1 className="text-3xl font-bold bg-gradient-to-r from-blue-400 to-cyan-400 bg-clip-text text-transparent flex items-center gap-2">
            <Activity /> Voice Mimicry Studio
            </h1>
            <p className="text-slate-400 text-sm mt-1">Real-time Visualization & Pitch Monitor</p>
        </div>
        
        {/* Indicators */}
        <div className="flex gap-4">
            <div className={`flex items-center gap-2 px-3 py-1 rounded-full text-xs font-bold border ${isMonitoring ? 'bg-green-500/20 border-green-500 text-green-400' : 'bg-slate-800 border-slate-700 text-slate-500'}`}>
                <div className={`w-2 h-2 rounded-full ${isMonitoring ? 'bg-green-500 animate-pulse' : 'bg-slate-500'}`}></div>
                MIC LIVE
            </div>
            <div className={`flex items-center gap-2 px-3 py-1 rounded-full text-xs font-bold border ${isRecording ? 'bg-red-500/20 border-red-500 text-red-400' : 'bg-slate-800 border-slate-700 text-slate-500'}`}>
                <div className={`w-2 h-2 rounded-full ${isRecording ? 'bg-red-500 animate-pulse' : 'bg-slate-500'}`}></div>
                REC
            </div>
            <div className={`flex items-center gap-2 px-3 py-1 rounded-full text-xs font-bold border ${isSystemRecording ? 'bg-purple-500/20 border-purple-500 text-purple-400' : 'bg-slate-800 border-slate-700 text-slate-500'}`}>
                <div className={`w-2 h-2 rounded-full ${isSystemRecording ? 'bg-purple-500 animate-pulse' : 'bg-slate-500'}`}></div>
                SYS REC
            </div>
        </div>
      </header>

      <main className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        
        {/* LEFT PANEL: VISUALIZER & STATS */}
        <div className="lg:col-span-8 flex flex-col gap-6">
            
            {/* Visualizer Area */}
            <div className="relative bg-slate-800/50 rounded-xl border border-slate-700 overflow-hidden shadow-2xl h-[400px]">
                <canvas 
                    ref={canvasRef} 
                    width={1200} 
                    height={400} 
                    className="w-full h-full object-cover"
                />
                
                {/* Floating Stats */}
                <div className="absolute top-4 left-4 bg-slate-900/80 backdrop-blur-md p-4 rounded-lg border border-slate-600">
                    <div className="text-slate-400 text-xs uppercase tracking-widest mb-1">Frequency</div>
                    <div className="text-4xl font-mono font-bold text-cyan-400">{currentHz} <span className="text-lg text-slate-500">Hz</span></div>
                </div>
                
                <div className="absolute top-4 right-4 bg-slate-900/80 backdrop-blur-md p-4 rounded-lg border border-slate-600 text-right">
                    <div className="text-slate-400 text-xs uppercase tracking-widest mb-1">Note</div>
                    <div className="text-4xl font-mono font-bold text-pink-400">{currentNote}</div>
                </div>

                {/* Status Overlay */}
                {!isMonitoring && !isPlayingRecorded && !isPlayingReference && !isSystemRecording && (
                    <div className="absolute inset-0 flex items-center justify-center bg-slate-900/40 backdrop-blur-sm">
                        <div className="text-slate-400 flex flex-col items-center">
                            <Activity className="w-12 h-12 mb-2 opacity-50"/>
                            <p>Standby - Start Monitoring to Visualize</p>
                        </div>
                    </div>
                )}
            </div>

            {/* Playback Controls Area */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {/* User Recording Playback */}
                <div className="bg-slate-800 p-4 rounded-xl border border-slate-700">
                    <h3 className="text-sm font-semibold text-slate-400 mb-3 flex items-center gap-2">
                        <Mic className="w-4 h-4"/> Your Recording
                    </h3>
                    <div className="flex items-center gap-3">
                        <button 
                            disabled={!recordedAudioBlob}
                            onClick={() => playBlob(recordedAudioBlob, false)}
                            className="flex-1 bg-blue-600 hover:bg-blue-500 disabled:bg-slate-700 disabled:text-slate-500 text-white py-2 rounded-lg font-medium transition flex items-center justify-center gap-2"
                        >
                            {isPlayingRecorded ? <Square className="w-4 h-4 fill-current"/> : <Play className="w-4 h-4 fill-current"/>}
                            {isPlayingRecorded ? "Stop" : "Play Recording"}
                        </button>
                    </div>
                </div>

                {/* Reference Playback */}
                <div className="bg-slate-800 p-4 rounded-xl border border-slate-700">
                    <h3 className="text-sm font-semibold text-slate-400 mb-3 flex items-center gap-2 justify-between">
                        <span className="flex items-center gap-2"><Monitor className="w-4 h-4"/> Reference</span>
                        {referenceAudioBlob && <span className="text-xs text-green-400 bg-green-900/30 px-2 py-0.5 rounded">Ready</span>}
                    </h3>
                    <div className="flex items-center gap-3">
                        <button 
                            disabled={!referenceAudioBlob}
                            onClick={() => playBlob(referenceAudioBlob, true)}
                            className="flex-1 bg-purple-600 hover:bg-purple-500 disabled:bg-slate-700 disabled:text-slate-500 text-white py-2 rounded-lg font-medium transition flex items-center justify-center gap-2"
                        >
                            {isPlayingReference ? <Square className="w-4 h-4 fill-current"/> : <Play className="w-4 h-4 fill-current"/>}
                            {isPlayingReference ? "Stop" : "Play Reference"}
                        </button>
                    </div>
                </div>
            </div>
        </div>

        {/* RIGHT PANEL: SETTINGS & CONTROLS */}
        <div className="lg:col-span-4 flex flex-col gap-6">
            
            {/* Device Selection */}
            <div className="bg-slate-800 p-6 rounded-xl border border-slate-700 shadow-lg">
                <div className="flex items-center gap-2 mb-4 text-slate-200 font-semibold">
                    <Settings className="w-5 h-5" /> Settings
                </div>
                
                <div className="space-y-4">
                    <div>
                        <label className="block text-xs text-slate-400 mb-1">Microphone Input</label>
                        <div className="relative">
                            <select 
                                value={selectedMicId}
                                onChange={(e) => setSelectedMicId(e.target.value)}
                                className="w-full bg-slate-900 border border-slate-600 rounded-lg py-2 px-3 text-sm focus:outline-none focus:border-blue-500"
                            >
                                {inputDevices.map(d => (
                                    <option key={d.deviceId} value={d.deviceId}>{d.label || `Microphone ${d.deviceId.slice(0,5)}...`}</option>
                                ))}
                            </select>
                            <Mic className="absolute right-3 top-2.5 w-4 h-4 text-slate-500 pointer-events-none"/>
                        </div>
                    </div>

                    <div>
                        <label className="block text-xs text-slate-400 mb-1">Speaker Output (Chrome/Edge Only)</label>
                        <div className="relative">
                            <select 
                                value={selectedSpeakerId}
                                onChange={(e) => setSelectedSpeakerId(e.target.value)}
                                className="w-full bg-slate-900 border border-slate-600 rounded-lg py-2 px-3 text-sm focus:outline-none focus:border-blue-500"
                            >
                                {outputDevices.map(d => (
                                    <option key={d.deviceId} value={d.deviceId}>{d.label || `Speaker ${d.deviceId.slice(0,5)}...`}</option>
                                ))}
                            </select>
                            <Volume2 className="absolute right-3 top-2.5 w-4 h-4 text-slate-500 pointer-events-none"/>
                        </div>
                    </div>

                    {/* Noise Cancellation Toggles */}
                    <div className="grid grid-cols-2 gap-2 pt-2">
                        <label className={`flex items-center justify-between p-3 rounded-lg border cursor-pointer transition-colors ${enableNoiseSuppression ? 'bg-blue-600/20 border-blue-500 text-blue-300' : 'bg-slate-900 border-slate-600 text-slate-400'}`}>
                            <span className="text-xs font-semibold">Noise Suppression</span>
                            <input 
                                type="checkbox" 
                                checked={enableNoiseSuppression}
                                onChange={(e) => {
                                    setEnableNoiseSuppression(e.target.checked);
                                    if(isMonitoring) alert("設定を適用するには、一度モニタリングを停止して再開してください。");
                                }}
                                className="w-4 h-4 accent-blue-500"
                            />
                        </label>
                        <label className={`flex items-center justify-between p-3 rounded-lg border cursor-pointer transition-colors ${enableEchoCancellation ? 'bg-blue-600/20 border-blue-500 text-blue-300' : 'bg-slate-900 border-slate-600 text-slate-400'}`}>
                            <span className="text-xs font-semibold">Echo Cancel</span>
                            <input 
                                type="checkbox" 
                                checked={enableEchoCancellation}
                                onChange={(e) => {
                                    setEnableEchoCancellation(e.target.checked);
                                    if(isMonitoring) alert("設定を適用するには、一度モニタリングを停止して再開してください。");
                                }}
                                className="w-4 h-4 accent-blue-500"
                            />
                        </label>
                    </div>
                    
                    <button onClick={getDevices} className="text-xs text-blue-400 hover:text-blue-300 flex items-center gap-1">
                        <RefreshCw className="w-3 h-3"/> Refresh List
                    </button>
                </div>
            </div>

            {/* Main Action Controls */}
            <div className="bg-slate-800 p-6 rounded-xl border border-slate-700 shadow-lg flex-1">
                <div className="flex items-center gap-2 mb-6 text-slate-200 font-semibold">
                    <Radio className="w-5 h-5" /> Studio Controls
                </div>

                <div className="space-y-4">
                    {/* Monitor Toggle */}
                    <button 
                        onClick={toggleMonitor}
                        disabled={isSystemRecording}
                        className={`w-full py-4 rounded-xl font-bold text-lg shadow-lg transition-all transform active:scale-95 flex items-center justify-center gap-3
                            ${isMonitoring 
                                ? 'bg-slate-700 text-red-400 border border-red-900 hover:bg-slate-600' 
                                : 'bg-gradient-to-r from-blue-600 to-cyan-600 hover:from-blue-500 hover:to-cyan-500 text-white'
                            }
                            ${isSystemRecording ? 'opacity-50 cursor-not-allowed' : ''}
                        `}
                    >
                        {isMonitoring ? <Square className="fill-current"/> : <Mic />}
                        {isMonitoring ? "STOP MONITORING" : "START MONITORING"}
                    </button>
                    
                    <p className="text-xs text-slate-500 text-center">
                        Hear yourself in real-time & see Hz
                    </p>

                    <hr className="border-slate-700 my-4"/>

                    {/* Recording Toggle */}
                    <button 
                        onClick={toggleRecording}
                        disabled={!isMonitoring}
                        className={`w-full py-3 rounded-lg font-bold transition-all flex items-center justify-center gap-2
                            ${isRecording 
                                ? 'bg-red-600 text-white animate-pulse' 
                                : 'bg-slate-700 hover:bg-slate-600 text-slate-200'
                            }
                            ${!isMonitoring ? 'opacity-50 cursor-not-allowed' : ''}
                        `}
                    >
                        <div className={`w-3 h-3 rounded-full ${isRecording ? 'bg-white' : 'bg-red-500'}`}></div>
                        {isRecording ? "STOP RECORDING" : "RECORD VOICE"}
                    </button>

                    <p className="text-xs text-slate-500 text-center">
                       Captures audio from your Mic
                    </p>

                    <hr className="border-slate-700 my-4"/>

                    {/* Reference Controls: System Record or File Upload */}
                    <div className="flex flex-col gap-2">
                        <button 
                            onClick={toggleSystemRecording}
                            disabled={isMonitoring}
                            className={`w-full py-3 rounded-lg font-bold transition-all flex items-center justify-center gap-2
                                ${isSystemRecording
                                    ? 'bg-purple-600 text-white animate-pulse' 
                                    : 'bg-slate-700 hover:bg-slate-600 text-purple-200 border border-purple-900'
                                }
                                ${isMonitoring ? 'opacity-50 cursor-not-allowed' : ''}
                            `}
                        >
                            {isSystemRecording ? <Square className="fill-current w-4 h-4"/> : <Save className="w-4 h-4"/>}
                            {isSystemRecording ? "STOP SYSTEM REC" : "CAPTURE SYSTEM AUDIO"}
                        </button>
                        
                        <div className="flex items-center gap-2">
                            <div className="h-px bg-slate-700 flex-1"></div>
                            <span className="text-[10px] text-slate-500">OR</span>
                            <div className="h-px bg-slate-700 flex-1"></div>
                        </div>

                        {/* Fallback: File Upload */}
                        <input 
                            type="file" 
                            accept="audio/*" 
                            ref={fileInputRef} 
                            onChange={handleFileUpload} 
                            className="hidden" 
                        />
                        <button 
                            onClick={triggerFileUpload}
                            className="w-full py-2 bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-300 rounded-lg text-sm font-medium transition flex items-center justify-center gap-2"
                        >
                            <Upload className="w-4 h-4" /> Load Audio File
                        </button>
                    </div>

                    <p className="text-xs text-slate-500 text-center">
                       声真似用: Use PC audio or File as reference
                    </p>
                </div>
            </div>

        </div>

      </main>
    </div>
  );
}