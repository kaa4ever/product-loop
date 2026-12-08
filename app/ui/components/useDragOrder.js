// Reordering a task list by dragging. Pressing a row and moving the pointer picks it up at once; holding the
// press still (a long press) picks it up too. While it is dragged, the row is faded
// and a line marks where it will be dropped. Releasing it on the list calls reorder(names) with the new order.
// Releasing it outside the list, or pressing Escape, puts it back. The first `pinned` rows cannot be dragged,
// and nothing can be dropped above them. With fewer than two rows, or without reorder, nothing can be dragged.
import { useEffect, useRef, useState } from "preact/hooks";

const holdMs = 400;
const moveThreshold = 4; // pixels the pointer moves while pressed before the row is picked up; less is a click

export function useDragOrder({ names, reorder, pinned = 0 }) {
  const list = useRef(null);
  const endPress = useRef(() => {}); // stops waiting for the pressed row to be picked up
  const dragged = useRef(false); // a drag ended since the last press: the click that follows it does not open the task
  const current = useRef(null);
  const [drag, setDrag] = useState(null); // { name, dropIndex } while a row is dragged; dropIndex is null outside the list
  const enabled = Boolean(reorder) && names.length > 1;

  const update = (next) => {
    current.current = next;
    setDrag(next);
  };

  const stopDrag = () => {
    dragged.current = true;
    update(null);
  };

  useEffect(() => {
    if (!drag) return;
    const move = (event) => update({ ...current.current, dropIndex: dropIndexAt(list.current, event, pinned) });
    const drop = () => {
      const { name, dropIndex } = current.current;
      stopDrag();
      if (dropIndex === null || !names.includes(name)) return;
      const order = moveTo(names, name, dropIndex);
      if (order.join("/") !== names.join("/")) reorder(order);
    };
    const escape = (event) => {
      if (event.key === "Escape") stopDrag();
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", drop);
    window.addEventListener("keydown", escape);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", drop);
      window.removeEventListener("keydown", escape);
    };
  }, [Boolean(drag), names, pinned, reorder]);

  useEffect(() => () => endPress.current(), []);

  // A press on a row: the row is picked up when the pointer moves more than moveThreshold, or after holdMs
  // without release. Releasing before that is a click. Presses on its buttons (e.g. the trash can) do not pick it up.
  const press = (event, name) => {
    dragged.current = false;
    const index = names.indexOf(name);
    if (!enabled || event.button !== 0 || index < pinned || event.target.closest?.("button")) return;
    endPress.current();
    const start = { x: event.clientX, y: event.clientY };
    const pickUp = (dropIndex) => {
      endPress.current();
      update({ name, dropIndex });
    };
    const move = (moveEvent) => {
      if (Math.hypot(moveEvent.clientX - start.x, moveEvent.clientY - start.y) > moveThreshold) {
        pickUp(dropIndexAt(list.current, moveEvent, pinned));
      }
    };
    const timer = setTimeout(() => pickUp(index), holdMs);
    const end = () => {
      clearTimeout(timer);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      endPress.current = () => {};
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    endPress.current = end;
  };

  // The classes a row gets while a row is dragged: "dragging" on the dragged row, "drop-before" or "drop-after"
  // on the row the line is drawn at.
  const rowClasses = (name, index) => {
    if (!drag) return [];
    const classes = [];
    if (name === drag.name) classes.push("dragging");
    if (drag.dropIndex === index) classes.push("drop-before");
    if (drag.dropIndex === names.length && index === names.length - 1) classes.push("drop-after");
    return classes;
  };

  return {
    list,
    sortable: enabled,
    dragging: Boolean(drag),
    rowProps: (name) => ({ onPointerDown: (event) => press(event, name) }),
    rowClasses,
    // True right after a drag, so the click that ends it does not open the task.
    endedDrag: () => dragged.current,
  };
}

// Where a row would be dropped for the pointer: the index of the row the line is drawn above (the number of
// rows when below the last one), never above the pinned rows. null when the pointer is outside the list.
function dropIndexAt(list, { clientX, clientY }, pinned) {
  if (!list) return null;
  const box = list.getBoundingClientRect();
  if (clientX < box.left || clientX > box.right || clientY < box.top || clientY > box.bottom) return null;
  const rowsAbove = [...list.children].filter((row) => {
    const rowBox = row.getBoundingClientRect();
    return clientY > rowBox.top + rowBox.height / 2;
  }).length;
  return Math.max(rowsAbove, pinned);
}

// The names with `name` moved to dropIndex (an index in the list before it moved).
function moveTo(names, name, dropIndex) {
  const from = names.indexOf(name);
  const order = names.filter((other) => other !== name);
  order.splice(dropIndex > from ? dropIndex - 1 : dropIndex, 0, name);
  return order;
}
