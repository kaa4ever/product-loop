// Agent Chat: the messages (scrolled to the newest) and the input.
import { useEffect, useRef } from "preact/hooks";
import { html, shell } from "../shell.js";
import { Message } from "./Message.js";
import { ChatInput } from "./ChatInput.js";

export function Chat() {
  const { messages, chatInput } = shell.use();
  const list = useRef(null);
  useEffect(() => {
    list.current.scrollTop = list.current.scrollHeight;
  }, [messages]);
  return html`
    <aside class="col chat">
      <div class="col-head"><span>Agent Chat</span></div>
      <div id="messages" ref=${list}>
        ${messages.map((m) => html`<${Message} key=${m.id} ...${m} />`)}
      </div>
      ${chatInput && html`<${ChatInput} />`}
    </aside>
  `;
}
