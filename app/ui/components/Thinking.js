// "Thinking." -> "Thinking.." -> "Thinking..." -> "Thinking.." and round again.
import { useEffect, useState } from "preact/hooks";
import { html } from "../shell.js";

const frames = ["Thinking.", "Thinking..", "Thinking...", "Thinking.."];

export function Thinking() {
  const [frame, setFrame] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setFrame((i) => (i + 1) % frames.length), 400);
    return () => clearInterval(timer);
  }, []);
  return html`<div class="msg thinking">${frames[frame]}</div>`;
}
