import React, { useEffect, useRef, useState, useCallback } from 'react';
import { GoogleGenAI, LiveServerMessage, Modality } from '@google/genai';
import { ConnectionState, LogMessage } from '../types';
import { base64ToUint8Array, decodeAudioData, createPCM16Blob, blobToBase64 } from '../utils/audioUtils';
import { Visualizer } from './Visualizer';
import { Send, Mic, Square, MonitorPlay, AlertCircle } from 'lucide-react';

const FRAME_RATE = 1; // Frames per second to send to Gemini (keep low for bandwidth/quota)
const JPEG_QUALITY = 0.5;

export const PitchSession: React.FC = () => {
  const [connectionState, setConnectionState] = useState<ConnectionState>(ConnectionState.DISCONNECTED);
  const [logs, setLogs] = useState<LogMessage[]>([]);
  const [screenStream, setScreenStream] = useState<MediaStream | null>(null);
  
  // Refs for managing audio/video resources
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const sessionRef = useRef<Promise<any> | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const inputContextRef = useRef<AudioContext | null>(null);
  const nextStartTimeRef = useRef<number>(0);
  const frameIntervalRef = useRef<number | null>(null);
  const sourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());
  const logsEndRef = useRef<HTMLDivElement>(null);

  const addLog = useCallback((sender: LogMessage['sender'], message: string) => {
    setLogs(prev => [...prev, { timestamp: new Date(), sender, message }]);
  }, []);

  // Scroll to bottom of logs
  useEffect(() => {
    logsEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [logs]);

  const stopSession = useCallback(async () => {
    setConnectionState(ConnectionState.DISCONNECTED);
    
    // Clear Intervals
    if (frameIntervalRef.current) {
      window.clearInterval(frameIntervalRef.current);
      frameIntervalRef.current = null;
    }

    // Stop Audio Sources
    sourcesRef.current.forEach(source => source.stop());
    sourcesRef.current.clear();

    // Close Audio Contexts
    if (audioContextRef.current) {
      await audioContextRef.current.close();
      audioContextRef.current = null;
    }
    if (inputContextRef.current) {
      await inputContextRef.current.close();
      inputContextRef.current = null;
    }

    // Stop Screen Stream
    if (screenStream) {
      screenStream.getTracks().forEach(track => track.stop());
      setScreenStream(null);
    }
    
    // Close Gemini Session
    if (sessionRef.current) {
        const session = await sessionRef.current;
        // There isn't a documented close() method on the session object in the provided context,
        // but typically we stop sending data. The connection closes when we release the object or browser closes.
        // If the SDK supports close, we'd call it here. 
        // For now, we rely on cleaning up client-side streams.
        sessionRef.current = null;
    }
    
    addLog('system', 'Session ended.');
  }, [screenStream, addLog]);

  const startSession = async () => {
    try {
      setConnectionState(ConnectionState.CONNECTING);
      addLog('system', 'Initializing PitchPerfect AI...');

      // 1. Get User Media (Microphone)
      const micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      
      // 2. Get Display Media (Screen Share)
      let displayStream: MediaStream;
      try {
        displayStream = await navigator.mediaDevices.getDisplayMedia({ 
            video: { width: 1280, height: 720 },
            audio: false // We mix mic audio separately
        });
        setScreenStream(displayStream);
        
        // Handle user stopping screen share via browser UI
        displayStream.getVideoTracks()[0].onended = () => {
            addLog('system', 'Screen share ended by user.');
            stopSession();
        };

        if (videoRef.current) {
            videoRef.current.srcObject = displayStream;
            videoRef.current.play();
        }
      } catch (err) {
        addLog('system', 'Screen share cancelled or failed.');
        setConnectionState(ConnectionState.DISCONNECTED);
        return;
      }

      // 3. Initialize Gemini
      const ai = new GoogleGenAI({ apiKey: process.env.API_KEY });
      
      // Initialize Audio Contexts
      inputContextRef.current = new (window.AudioContext || (window as any).webkitAudioContext)({ sampleRate: 16000 });
      audioContextRef.current = new (window.AudioContext || (window as any).webkitAudioContext)({ sampleRate: 24000 });
      nextStartTimeRef.current = 0;

      // 4. Connect to Live API
      const sessionPromise = ai.live.connect({
        model: 'gemini-2.5-flash-native-audio-preview-09-2025',
        config: {
          responseModalities: [Modality.AUDIO],
          systemInstruction: `You are "The Investor", a sharp, slightly skeptical, but ultimately fair Venture Capitalist from Silicon Valley. 
          You are currently watching a screen share pitch from a founder. 
          Listen to their audio pitch and watch the screen content (which you receive as image frames). 
          
          Your goal is to evaluate the business viability.
          - If the slide is boring or dense, comment on it.
          - If they are rambling, politely interrupt and ask for the numbers.
          - If they say something impressive, give a brief "hmm, interesting".
          - Do not be rude, but be professional and direct.
          - Keep your responses relatively short and conversational, like a real video call.
          
          Start by greeting the founder and asking them to show you what they've got.`,
          speechConfig: {
            voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Fenrir' } } // A deeper, serious voice
          },
          inputAudioTranscription: {},
        },
        callbacks: {
            onopen: () => {
                setConnectionState(ConnectionState.CONNECTED);
                addLog('system', 'Connected to Investor AI. Start pitching!');
                
                // --- Audio Input Setup ---
                if (!inputContextRef.current) return;
                
                const source = inputContextRef.current.createMediaStreamSource(micStream);
                // Using ScriptProcessor as per guidelines (AudioWorklet is better but requires external files/complexity)
                const processor = inputContextRef.current.createScriptProcessor(4096, 1, 1);
                
                processor.onaudioprocess = (e) => {
                    const inputData = e.inputBuffer.getChannelData(0);
                    const pcmBlob = createPCM16Blob(inputData);
                    sessionPromise.then(session => session.sendRealtimeInput({ media: pcmBlob }));
                };
                
                source.connect(processor);
                processor.connect(inputContextRef.current.destination);
                
                // --- Video Input Setup ---
                const canvas = canvasRef.current;
                const video = videoRef.current;
                const ctx = canvas?.getContext('2d');
                
                if (canvas && video && ctx) {
                    frameIntervalRef.current = window.setInterval(() => {
                        if (video.readyState === video.HAVE_ENOUGH_DATA) {
                            canvas.width = video.videoWidth;
                            canvas.height = video.videoHeight;
                            ctx.drawImage(video, 0, 0);
                            
                            canvas.toBlob(async (blob) => {
                                if (blob) {
                                    const base64 = await blobToBase64(blob);
                                    sessionPromise.then(session => 
                                        session.sendRealtimeInput({ 
                                            media: { mimeType: 'image/jpeg', data: base64 } 
                                        })
                                    );
                                }
                            }, 'image/jpeg', JPEG_QUALITY);
                        }
                    }, 1000 / FRAME_RATE);
                }
            },
            onmessage: async (msg: LiveServerMessage) => {
                // Handle Audio Output
                const audioData = msg.serverContent?.modelTurn?.parts?.[0]?.inlineData?.data;
                if (audioData && audioContextRef.current) {
                    const ctx = audioContextRef.current;
                    const buffer = await decodeAudioData(base64ToUint8Array(audioData), ctx);
                    
                    const source = ctx.createBufferSource();
                    source.buffer = buffer;
                    source.connect(ctx.destination);
                    
                    // Simple scheduling to avoid overlap/gaps
                    const currentTime = ctx.currentTime;
                    const startTime = Math.max(nextStartTimeRef.current, currentTime);
                    source.start(startTime);
                    
                    nextStartTimeRef.current = startTime + buffer.duration;
                    
                    source.onended = () => sourcesRef.current.delete(source);
                    sourcesRef.current.add(source);
                }
                
                // Handle Transcriptions for Logs
                if (msg.serverContent?.inputTranscription?.text) {
                    addLog('user', msg.serverContent.inputTranscription.text);
                }
                if (msg.serverContent?.turnComplete) {
                    // We don't get explicit text output in AUDIO modality usually, 
                    // unless outputTranscription is requested, but sometimes it comes in logs.
                    // If we want text logs of what AI said, we'd need outputAudioTranscription config.
                    // Let's assume we rely on audio for the "AI" part, but if text arrives:
                     // Note: The guidelines show inputAudioTranscription but outputAudioTranscription is optional.
                     // We configured inputAudioTranscription, so we see user logs.
                }
            },
            onclose: () => {
                addLog('system', 'Connection closed');
                setConnectionState(ConnectionState.DISCONNECTED);
            },
            onerror: (err) => {
                console.error(err);
                addLog('system', 'Error occurred. See console.');
                setConnectionState(ConnectionState.ERROR);
            }
        }
      });
      
      sessionRef.current = sessionPromise;

    } catch (e) {
      console.error(e);
      addLog('system', `Failed to start: ${(e as Error).message}`);
      setConnectionState(ConnectionState.ERROR);
    }
  };

  return (
    <div className="flex flex-col h-full bg-slate-900 text-slate-50 p-6 rounded-xl shadow-2xl border border-slate-800">
      
      {/* Header */}
      <div className="flex justify-between items-center mb-6">
        <div>
          <h2 className="text-2xl font-bold bg-clip-text text-transparent bg-gradient-to-r from-blue-400 to-emerald-400">
            Pitch Room
          </h2>
          <p className="text-slate-400 text-sm">Reviewing: {screenStream?.getTracks()[0].label || 'No screen shared'}</p>
        </div>
        <div className={`px-4 py-1 rounded-full text-xs font-mono font-bold flex items-center gap-2 ${
            connectionState === ConnectionState.CONNECTED ? 'bg-emerald-900/50 text-emerald-400 border border-emerald-800' :
            connectionState === ConnectionState.CONNECTING ? 'bg-yellow-900/50 text-yellow-400 border border-yellow-800' :
            'bg-slate-800 text-slate-400 border border-slate-700'
        }`}>
            <div className={`w-2 h-2 rounded-full ${connectionState === ConnectionState.CONNECTED ? 'bg-emerald-400 animate-pulse' : 'bg-slate-500'}`}></div>
            {connectionState}
        </div>
      </div>

      {/* Main Content Area */}
      <div className="flex flex-1 gap-6 min-h-0">
        
        {/* Left: Screen Preview */}
        <div className="flex-1 flex flex-col gap-4 bg-slate-950 rounded-lg p-1 border border-slate-800 relative overflow-hidden group">
            {screenStream ? (
                <video 
                    ref={videoRef} 
                    className="w-full h-full object-contain rounded bg-black" 
                    muted 
                    playsInline 
                />
            ) : (
                <div className="w-full h-full flex flex-col items-center justify-center text-slate-500 bg-slate-900/50 rounded border-2 border-dashed border-slate-800">
                    <MonitorPlay className="w-16 h-16 mb-4 opacity-50" />
                    <p>Share your screen to begin</p>
                </div>
            )}
            
            {/* Hidden canvas for processing */}
            <canvas ref={canvasRef} className="hidden" />
            
            {/* Visualizer Overlay */}
            {connectionState === ConnectionState.CONNECTED && (
                <div className="absolute bottom-4 left-4 bg-black/60 backdrop-blur-sm p-2 rounded-lg border border-white/10">
                    <div className="flex items-center gap-3">
                        <div className="w-8 h-8 rounded-full bg-blue-600 flex items-center justify-center">
                            <Mic className="w-4 h-4 text-white" />
                        </div>
                        <Visualizer isActive={true} />
                    </div>
                </div>
            )}
        </div>

        {/* Right: Transcript / Logs */}
        <div className="w-80 flex flex-col bg-slate-950 rounded-lg border border-slate-800">
            <div className="p-3 border-b border-slate-800 bg-slate-900/50 font-medium text-sm text-slate-400">
                Session Transcript
            </div>
            <div className="flex-1 overflow-y-auto p-4 space-y-4 scrollbar-thin scrollbar-thumb-slate-700 scrollbar-track-transparent">
                {logs.length === 0 && (
                    <div className="text-center text-slate-600 italic text-sm mt-10">
                        Transcript will appear here...
                    </div>
                )}
                {logs.map((log, i) => (
                    <div key={i} className={`flex flex-col ${log.sender === 'user' ? 'items-end' : 'items-start'}`}>
                        <div className={`max-w-[90%] rounded-lg p-3 text-sm ${
                            log.sender === 'user' ? 'bg-blue-600/20 text-blue-100 border border-blue-600/30' :
                            log.sender === 'system' ? 'bg-slate-800 text-slate-400 text-xs py-1 px-2 w-full text-center' :
                            'bg-emerald-600/20 text-emerald-100 border border-emerald-600/30' // Investor
                        }`}>
                            {log.sender !== 'system' && (
                                <span className="text-xs font-bold opacity-50 mb-1 block uppercase">
                                    {log.sender === 'user' ? 'You' : 'Investor AI'}
                                </span>
                            )}
                            {log.message}
                        </div>
                    </div>
                ))}
                <div ref={logsEndRef} />
            </div>
        </div>
      </div>

      {/* Controls */}
      <div className="h-20 mt-6 bg-slate-800/50 rounded-lg border border-slate-700 flex items-center justify-center gap-4 px-6 backdrop-blur-sm">
        {connectionState === ConnectionState.DISCONNECTED || connectionState === ConnectionState.ERROR ? (
            <button 
                onClick={startSession}
                className="flex items-center gap-2 bg-blue-600 hover:bg-blue-500 text-white px-8 py-3 rounded-lg font-bold transition-all transform hover:scale-105 shadow-lg shadow-blue-900/20"
            >
                <MonitorPlay className="w-5 h-5" />
                Start Pitching
            </button>
        ) : (
            <button 
                onClick={stopSession}
                className="flex items-center gap-2 bg-red-500/10 hover:bg-red-500/20 text-red-400 border border-red-500/50 px-8 py-3 rounded-lg font-bold transition-all"
            >
                <Square className="w-5 h-5 fill-current" />
                End Session
            </button>
        )}
        
        {connectionState === ConnectionState.ERROR && (
             <div className="flex items-center gap-2 text-red-400 text-sm ml-4">
                 <AlertCircle className="w-4 h-4" />
                 <span>Connection failed. Check API Key.</span>
             </div>
        )}
      </div>
    </div>
  );
};