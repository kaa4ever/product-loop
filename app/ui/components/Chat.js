// Agent Chat: the messages (scrolled to the newest) and the input. Its left border can be dragged to
// make the chat wider or narrower; the width is kept for next time.
import { useEffect, useRef } from "preact/hooks";
import { html, shell } from "../shell.js";
import { Message } from "./Message.js";
import { ChatInput } from "./ChatInput.js";

const widthKey = "chat-width";
const minWidth = 260; // the chat
const minContent = 360; // the spec next to it

function savedWidth() {
  try {
    return Number(localStorage.getItem(widthKey)) || 0;
  } catch {
    return 0;
  }
}

// Sets the chat column's width on the grid (.main), within the limits of the window.
function setWidth(main, width) {
  const sidebar = main.firstElementChild?.getBoundingClientRect().width || 0;
  const max = main.getBoundingClientRect().width - sidebar - minContent;
  const clamped = Math.round(Math.max(minWidth, Math.min(width, max)));
  main.style.setProperty("--chat-width", `${clamped}px`);
  return clamped;
}

export function Chat() {
  const { messages, chatInput } = shell.use();
  const list = useRef(null);
  const aside = useRef(null);
  useEffect(() => {
    list.current.scrollTop = list.current.scrollHeight;
  }, [messages]);

  // The saved width while the chat is shown; the default width (styles.css) once it is gone.
  useEffect(() => {
    const main = aside.current.closest(".main");
    if (savedWidth()) setWidth(main, savedWidth());
    return () => main.style.removeProperty("--chat-width");
  }, []);

  function startResize(e) {
    if (e.button !== 0) return;
    e.preventDefault();
    const main = aside.current.closest(".main");
    const right = main.getBoundingClientRect().right;
    let width = aside.current.getBoundingClientRect().width;
    document.body.classList.add("resizing");
    const move = (ev) => {
      width = setWidth(main, right - ev.clientX);
    };
    const stop = () => {
      document.body.classList.remove("resizing");
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", stop);
      try {
        localStorage.setItem(widthKey, String(width));
      } catch {
        // The width is only not kept for next time.
      }
    };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", stop);
  }

  // Double-click goes back to the default width.
  function resetWidth() {
    aside.current.closest(".main").style.removeProperty("--chat-width");
    try {
      localStorage.removeItem(widthKey);
    } catch {
      // Nothing was kept.
    }
  }

  return html`
    <aside class="col chat" ref=${aside}>
      <div class="chat-resize" role="separator" aria-orientation="vertical" aria-label="Resize chat" title="Drag to resize"
        onMouseDown=${startResize} onDblClick=${resetWidth} />
      <div class="col-head"><span>Agent Chat</span></div>
      <div id="messages" ref=${list}>
        ${messages.map((m) => html`<${Message} key=${m.id} ...${m} />`)}
      </div>
      ${chatInput && html`<${ChatInput} />`}
    </aside>
  `;
}
