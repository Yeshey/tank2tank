const TRACKS = ['turbo-arcade.mp3', 'pixel-pursuit.mp3'];

export type MusicPlayer = Pick<HTMLAudioElement,
  'src' | 'volume' | 'currentTime' | 'paused' | 'onended' | 'onerror' | 'play' | 'pause'>;

export function createMusicRotation(createPlayer: () => MusicPlayer | null, volume: number, random = Math.random) {
  let player: MusicPlayer | null = null;
  let previous: string | undefined;
  let repeats = 0;
  let enabled = false;
  let pending = false;
  let generation = 0;
  let nextAt = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const scheduleSilence = () => {
    repeats = 0;
    nextAt = Date.now() + 180_000 + Math.floor(random() * 120_001);
    advance();
  };

  function advance() {
    clearTimeout(timer);
    timer = undefined;
    if (!enabled) return;
    if (repeats === 0) {
      const remaining = nextAt - Date.now();
      if (remaining > 0) {
        timer = setTimeout(advance, remaining);
        return;
      }
    }
    player ??= createPlayer();
    const current = player;
    if (!current) return;
    if (repeats === 0) {
      const choices = TRACKS.length > 1 ? TRACKS.filter(track => track !== previous) : TRACKS;
      previous = choices[Math.floor(random() * choices.length)];
      repeats = random() < 0.5 ? 2 : 3;
      current.volume = volume;
      current.src = `./music/${previous}`;
      current.onended = () => {
        repeats -= 1;
        if (repeats === 0) scheduleSilence();
        else {
          current.currentTime = 0;
          advance();
        }
      };
      current.onerror = scheduleSilence;
    }
    if (!current.paused || pending) return;
    const token = generation;
    pending = true;
    void current.play().catch(() => undefined).finally(() => {
      if (token === generation) pending = false;
    });
  }

  return {
    setEnabled(next: boolean) {
      enabled = next;
      if (enabled) advance();
      else {
        generation += 1;
        pending = false;
        clearTimeout(timer);
        timer = undefined;
        player?.pause();
      }
    },
    isPlaying: () => enabled && !!player && !player.paused,
    dispose() {
      this.setEnabled(false);
      if (player) {
        player.onended = null;
        player.onerror = null;
        player.src = '';
      }
      player = null;
      previous = undefined;
      nextAt = 0;
      repeats = 0;
    },
  };
}
