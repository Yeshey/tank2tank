// src/App.tsx
import { Suspense, useState /* remove lazy */ } from 'react';
import { HomeScreen } from './components/HomeScreen';
// Import GameScene directly again
import { GameScene } from './components/GameScene';
import './index.css';
import { sharedAudioEngine } from './lib/audio';
import { loadTankSession } from './lib/sessionPersist';
// (src/App.css deleted #29953639 — Vite-template leftovers (.logo/.card/
// .read-the-docs) with zero consumers; #root sizing lives in index.css.)

// Remove lazy import: const LazyGameScene = lazy(() => import('./components/GameScene'));

function App() {
  const [initialSession] = useState(() => loadTankSession());
  const [isLoggedIn, setIsLoggedIn] = useState(() => initialSession !== null);
  const [playerName, setPlayerName] = useState(() => initialSession?.playerName ?? '');

   const handleStartGame = (name: string) => {
     sharedAudioEngine().startMusic();
     setPlayerName(name);
     setIsLoggedIn(true);
   };

  return (
      // Ensure this div takes full viewport height/width
      <div className="app-viewport-root">
          {!isLoggedIn ? (
              <HomeScreen onStart={handleStartGame} />
          ) : (
              <Suspense fallback={<div style={{display: 'flex', justifyContent: 'center', alignItems: 'center', height: '100%'}}>Loading 3D Scene...</div>}>
                  <GameScene playerName={playerName} />
              </Suspense>
          )}
      </div>
  );
}
export default App;