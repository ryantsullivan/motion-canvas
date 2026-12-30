import { useEffect, useState } from 'react';
import { useEditor } from './hooks';
import { Film } from './icons';
import { askPicture } from './pictures';

/** The picture of a scene. The last one stays until the new one has come, so that nothing flashes. */
export function Card({ url, shape }: { url: string | undefined; shape: number }) {
  const [shown, setShown] = useState<string | null>(null);
  const [, { connection }] = useEditor();
  // One that did not come is asked for again when the connection is back.
  const away = connection === 'offline' || connection === 'connecting';
  useEffect(() => {
    if (!url) return setShown(null);
    if (away) return;
    let given = false;
    let giveUp = () => {};
    // Typing changes a scene many times a second, and only the last picture is wanted.
    const wait = setTimeout(() => {
      giveUp = askPicture(url, () => !given && setShown(url));
    }, 400);
    return () => {
      given = true;
      clearTimeout(wait);
      giveUp();
    };
  }, [url, away]);
  return (
    <span className="mc-card" style={{ aspectRatio: shape }}>
      {shown ? <img src={shown} alt="" draggable={false} /> : <Film size={16} aria-hidden="true" />}
    </span>
  );
}
