import React from 'react';
import { PitchSession } from './components/PitchSession';
import { Activity } from 'lucide-react';

const App: React.FC = () => {
  return (
    <div className="min-h-screen bg-slate-950 text-slate-200 font-sans selection:bg-blue-500/30">
      {/* Top Navigation Bar */}
      <header className="h-16 border-b border-slate-800 bg-slate-900/80 backdrop-blur-md fixed top-0 w-full z-10 flex items-center justify-between px-6 lg:px-12">
        <div className="flex items-center gap-2">
          <div className="bg-gradient-to-tr from-blue-600 to-emerald-500 p-2 rounded-lg">
            <Activity className="w-5 h-5 text-white" />
          </div>
          <h1 className="text-xl font-bold tracking-tight text-white">
            PitchPerfect <span className="text-slate-400 font-normal">AI</span>
          </h1>
        </div>
        <div className="flex items-center gap-4 text-sm text-slate-400">
           <span className="hidden sm:inline">Powered by Gemini 2.5 Live API</span>
           <a 
             href="https://ai.google.dev" 
             target="_blank" 
             rel="noreferrer"
             className="px-3 py-1 rounded bg-slate-800 hover:bg-slate-700 transition-colors border border-slate-700 text-slate-300"
           >
             Docs
           </a>
        </div>
      </header>

      {/* Main Layout */}
      <main className="pt-20 pb-8 px-4 h-screen flex flex-col max-w-7xl mx-auto">
        
        {/* Intro / Context */}
        <div className="mb-6 text-center">
             <h2 className="text-3xl lg:text-4xl font-extrabold text-white mb-2">
                 Practice your pitch with a <span className="text-transparent bg-clip-text bg-gradient-to-r from-blue-400 to-emerald-400">virtual investor</span>.
             </h2>
             <p className="text-slate-400 max-w-2xl mx-auto">
                 Share your screen, enable your mic, and start talking. The AI will watch your slides and listen to your voice, responding with audible feedback in real-time.
             </p>
        </div>

        {/* The Pitch Interface */}
        <div className="flex-1 min-h-0">
             <PitchSession />
        </div>
      </main>
    </div>
  );
};

export default App;
