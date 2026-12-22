// Small previews of the images ([{ path, url, name }]) of an answer. With onRemove(image), each has an X to remove it.
import { html } from "../shell.js";

export function Thumbnails({ images, onRemove }) {
  if (!images?.length) return null;
  return html`
    <div class="thumbnails">
      ${images.map((image) => html`
        <div class="thumbnail" key=${image.path}>
          <img src=${image.url} alt=${image.name} title=${image.name} />
          ${onRemove && html`
            <button type="button" class="thumbnail-remove" title="Remove image" aria-label="Remove image" onClick=${() => onRemove(image)}>
              <svg viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M3 3l6 6M9 3l-6 6"/></svg>
            </button>
          `}
        </div>
      `)}
    </div>
  `;
}
