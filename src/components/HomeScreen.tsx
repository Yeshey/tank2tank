import React, { useEffect, useState } from 'react';
import './HomeScreen.css'; // We'll create this CSS file
import { isTouchLayoutEnabled, homeScreenScale } from '../constants';
import { useTouchLayout } from '../hooks/useTouchLayout';

interface HomeScreenProps {
  onStart: (name: string) => void; // Callback function when starting
}

export function HomeScreen({ onStart }: HomeScreenProps) {
  const [playerName, setPlayerName] = useState('');
  // Entry-screen fit: the natural box (~447px tall) overflows a
  // short-landscape phone (390px tall) and the page is overflow:hidden,
  // so title/hint clipped off-screen with no scroll to reach them.
  // useTouchLayout re-evaluates live on resize/orientation/pageshow, so
  // rotating the phone while still on the entry screen rescales the
  // box (CSS zoom via homeScreenScale) instead of staying clipped;
  // the signature is the re-render trigger, the scale is pure geometry.
  const { signature } = useTouchLayout();
  void signature;
  // Visual-viewport height (keyboard / URL-bar / pinch shrink it with
  // NO layout resize and NO signature flip): a landscape 390->250px
  // shrink used to keep the 390px scale and clip the box. Track it
  // live and feed it to homeScreenScale, which prefers it when
  // finite-positive (#29953656 Lane 1).
  const [vvHeight, setVvHeight] = useState<number | undefined>(() =>
    typeof window !== 'undefined' ? window.visualViewport?.height : undefined);
  useEffect(() => {
    const vv = typeof window !== 'undefined' ? window.visualViewport : null;
    if (!vv) return;
    const sync = () => setVvHeight(vv.height);
    sync();
    vv.addEventListener('resize', sync);
    vv.addEventListener('scroll', sync);
    return () => { vv.removeEventListener('resize', sync); vv.removeEventListener('scroll', sync); };
  }, []);
  const scale = homeScreenScale({ visualViewportHeightPx: vvHeight });

  const handleStartClick = () => {
    if (playerName.trim()) {
      onStart(playerName.trim());
    } else {
      alert('Please enter a name for your tank!');
    }
  };

  const handleInputChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    setPlayerName(event.target.value);
  };

   const handleKeyPress = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      handleStartClick();
    }
  };


  return (
    <div className="home-screen-container">
      <div className="home-screen-box" data-testid="home-screen-box" style={{ zoom: scale }}>
        <h1>Tank2Tank</h1>
        <p>Enter your tank name:</p>
        <input
          type="text"
          value={playerName}
          onChange={handleInputChange}
          onKeyPress={handleKeyPress} // Allow Enter key
          placeholder="Tank Commander"
          maxLength={20} // Optional: limit name length
          autoFocus // Focus the input on load
        />
        <button onClick={handleStartClick}>Start Game</button>
        <p data-testid="controls-hint" style={{ marginTop: 12, fontSize: 13, opacity: 0.75 }}>
          {isTouchLayoutEnabled()
            ? 'Touch twin sticks · Turn sideways for a larger view. Drive left, aim right, or drag FIRE to aim and shoot.'
            : '⌨️ WASD to drive · mouse to aim · click / Space to fire.'}
        </p>
      </div>
    </div>
  );
}