import { useEffect, useRef } from 'react';
import { useReducedMotion } from 'motion/react';

/** Gold, cream and the felt's own green: the table's colours, thrown upwards. */
const COLOURS = ['#d4af37', '#e7cf86', '#f4efe3', '#6ee7a8', '#ff6b57'];

interface Bit {
  x: number; y: number; vx: number; vy: number;
  spin: number; angle: number; size: number; colour: string;
}

/**
 * A burst of paper for the winners, on a canvas rather than in the DOM: two
 * hundred elements animating position and rotation would be two hundred layers
 * for the compositor, and this screen already carries a modal over a felt.
 *
 * It fires once and stops itself once the last piece is off the bottom — a
 * celebration that keeps going is a celebration you end up wanting to close.
 */
export default function Confetti() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const reduced = useReducedMotion();

  useEffect(() => {
    if (reduced) return;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;

    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const box = canvas.getBoundingClientRect();
    canvas.width  = box.width  * dpr;
    canvas.height = box.height * dpr;
    ctx.scale(dpr, dpr);

    const { width: w, height: h } = box;
    // Two fountains rather than one, from the bottom corners: a single spout in
    // the middle would fire straight through the panel the eye is reading.
    const bits: Bit[] = [];
    for (const side of [0, 1]) {
      const originX = side === 0 ? w * 0.12 : w * 0.88;
      for (let i = 0; i < 90; i++) {
        const angle = (-Math.PI / 2) + (side === 0 ? 1 : -1) * (0.18 + Math.random() * 0.5);
        const speed = 9 + Math.random() * 9;
        bits.push({
          x: originX, y: h + 8,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed,
          spin: (Math.random() - 0.5) * 0.32,
          angle: Math.random() * Math.PI,
          size: 5 + Math.random() * 6,
          colour: COLOURS[Math.floor(Math.random() * COLOURS.length)],
        });
      }
    }

    let frame = 0;
    const GRAVITY = 0.26;
    const DRAG    = 0.992;

    const step = () => {
      ctx.clearRect(0, 0, w, h);
      let alive = 0;

      for (const b of bits) {
        b.vy += GRAVITY;
        b.vx *= DRAG;
        b.x  += b.vx;
        b.y  += b.vy;
        b.angle += b.spin;
        if (b.y - b.size > h) continue;
        alive++;

        ctx.save();
        ctx.translate(b.x, b.y);
        ctx.rotate(b.angle);
        ctx.fillStyle = b.colour;
        // Scaling the height by the cosine of the spin is what makes a flat
        // rectangle read as a piece of paper turning over.
        ctx.fillRect(-b.size / 2, -b.size / 2, b.size, b.size * Math.abs(Math.cos(b.angle)) + 1);
        ctx.restore();
      }

      if (alive > 0) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);

    return () => cancelAnimationFrame(frame);
  }, [reduced]);

  if (reduced) return null;
  return <canvas className="confetti" ref={canvasRef} aria-hidden="true" />;
}
