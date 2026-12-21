import { useState, type ReactNode } from 'react';
import {
  closestCenter,
  DndContext,
  DragOverlay,
  KeyboardSensor,
  MouseSensor,
  PointerSensor,
  TouchSensor,
  useSensor,
  useSensors,
  type Announcements,
  type DragEndEvent,
  type DragStartEvent,
} from '@dnd-kit/core';
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  rectSortingStrategy,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { isMinimalMotion } from '../lib/prefs';

export { arrayMove };

/**
 * Wraps a list of rows so they can be dragged into a new order.
 *
 * `activation`:
 *  - 'handle' (default): only a DragHandle starts a drag; a 4px mouse move
 *    or pointer move activates, so clicks on the rest of the row still work.
 *  - 'card': the whole item is the handle (used by the Budget card's
 *    Reorder mode, where editing is switched off). Mouse activates after
 *    4px; touch after a short press-and-hold, so swiping still scrolls the
 *    page on phones.
 * Keyboard always works: focus an item's handle, Space to lift, arrow keys
 * to move, Space to drop, Escape to cancel — announced to screen readers
 * by name via `labelOf`.
 */
export function SortableList({
  ids,
  onReorder,
  layout = 'list',
  activation = 'handle',
  labelOf,
  renderOverlay,
  children,
}: {
  ids: string[];
  onReorder: (nextIds: string[]) => void;
  /** 'grid' for multi-column layouts (budget capsules), where items move in two dimensions. */
  layout?: 'list' | 'grid';
  activation?: 'handle' | 'card';
  /** Human name of an item, for the screen-reader announcements. */
  labelOf?: (id: string) => string;
  /** A lifted copy of the item drawn under the pointer while dragging. */
  renderOverlay?: (id: string) => ReactNode;
  children: ReactNode;
}) {
  const [activeId, setActiveId] = useState<string | null>(null);
  const pointer = useSensor(PointerSensor, { activationConstraint: { distance: 4 } });
  const mouse = useSensor(MouseSensor, { activationConstraint: { distance: 4 } });
  const touch = useSensor(TouchSensor, { activationConstraint: { delay: 180, tolerance: 8 } });
  const keyboard = useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates });
  const sensors = useSensors(...(activation === 'card' ? [mouse, touch, keyboard] : [pointer, keyboard]));

  const name = (id: string | number) => labelOf?.(String(id)) ?? 'item';
  const position = (id: string | number | undefined) => (id === undefined ? 0 : ids.indexOf(String(id)) + 1);
  const announcements: Announcements = {
    onDragStart: ({ active }) => `Picked up ${name(active.id)}, position ${position(active.id)} of ${ids.length}.`,
    onDragOver: ({ active, over }) => (over ? `${name(active.id)} moved to position ${position(over.id)} of ${ids.length}.` : `${name(active.id)} is not over a position.`),
    onDragEnd: ({ active, over }) => (over ? `${name(active.id)} dropped at position ${position(over.id)} of ${ids.length}.` : `${name(active.id)} dropped.`),
    onDragCancel: ({ active }) => `Reordering cancelled. ${name(active.id)} returned to position ${position(active.id)}.`,
  };

  function handleDragEnd(e: DragEndEvent) {
    setActiveId(null);
    const { active, over } = e;
    if (!over || active.id === over.id) return;
    const oldIndex = ids.indexOf(String(active.id));
    const newIndex = ids.indexOf(String(over.id));
    if (oldIndex === -1 || newIndex === -1) return;
    onReorder(arrayMove(ids, oldIndex, newIndex));
  }

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      onDragStart={(e: DragStartEvent) => setActiveId(String(e.active.id))}
      onDragCancel={() => setActiveId(null)}
      onDragEnd={handleDragEnd}
      accessibility={{
        announcements,
        screenReaderInstructions: {
          draggable: 'To reorder, press Space or Enter to pick up. Use the arrow keys to move, Space or Enter to drop, Escape to cancel.',
        },
      }}
    >
      <SortableContext items={ids} strategy={layout === 'grid' ? rectSortingStrategy : verticalListSortingStrategy}>
        {children}
      </SortableContext>
      {renderOverlay && (
        <DragOverlay dropAnimation={isMinimalMotion() ? null : { duration: 260, easing: 'cubic-bezier(0.2, 0.9, 0.25, 1)' }}>
          {activeId ? renderOverlay(activeId) : null}
        </DragOverlay>
      )}
    </DndContext>
  );
}

type HandleProps = Pick<ReturnType<typeof useSortable>, 'attributes' | 'listeners' | 'setActivatorNodeRef'> & {
  isDragging?: boolean;
};

/**
 * One draggable row. By default only the drag handle starts a drag, so
 * inputs and buttons inside still work. With `overlay`, the original stays
 * in place as a faint placeholder while a lifted copy follows the pointer.
 */
export function SortableRow({
  id,
  className,
  overlay,
  children,
}: {
  id: string;
  className?: string;
  overlay?: boolean;
  children: (handle: HandleProps) => ReactNode;
}) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id });
  return (
    <div
      ref={setNodeRef}
      className={className}
      style={{
        transform: CSS.Translate.toString(transform),
        transition,
        opacity: isDragging ? (overlay ? 0.35 : 0.6) : 1,
        scale: isDragging && !overlay ? '1.02' : undefined,
        position: 'relative',
        zIndex: isDragging ? 10 : undefined,
      }}
    >
      {children({ attributes, listeners, setActivatorNodeRef, isDragging })}
    </div>
  );
}

/** Six-dot grip — the part of a row that starts a drag. `visible` keeps it shown instead of revealing on hover. */
export function DragHandle({ attributes, listeners, setActivatorNodeRef, visible = false, label = 'Drag to reorder' }: HandleProps & { visible?: boolean; label?: string }) {
  return (
    <button
      type="button"
      ref={setActivatorNodeRef}
      {...attributes}
      {...listeners}
      aria-label={label}
      className={`${visible ? '' : 'reveal '}-m-1.5 shrink-0 cursor-grab touch-none rounded-lg p-1.5 text-faint hover:bg-raised/60 hover:text-ink active:cursor-grabbing`}
    >
      <svg viewBox="0 0 16 16" width="14" height="14" fill="currentColor" aria-hidden="true">
        <circle cx="5" cy="3" r="1.3" />
        <circle cx="11" cy="3" r="1.3" />
        <circle cx="5" cy="8" r="1.3" />
        <circle cx="11" cy="8" r="1.3" />
        <circle cx="5" cy="13" r="1.3" />
        <circle cx="11" cy="13" r="1.3" />
      </svg>
    </button>
  );
}
