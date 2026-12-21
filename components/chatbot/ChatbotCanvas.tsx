'use client';

import { memo, useCallback, useEffect, useMemo } from 'react';
import {
  Background,
  Controls,
  Handle,
  MarkerType,
  Position,
  ReactFlow,
  useNodesState,
  type Connection,
  type Edge,
  type Node,
  type NodeProps,
} from '@xyflow/react';
import { Bot, Clock, ExternalLink, FileText, Hand, HelpCircle, Link2, List, MessageSquare, MousePointerClick, Star } from 'lucide-react';
import { STEP_TYPE_LABELS, WAITING_TYPES, type ChatbotStep, type ChatbotStepType } from '@/lib/chatbot/types';

export interface StepStats {
  reached: number;
  answered: number;
  timedOut: number;
  waiting: number;
}

type StepNodeData = {
  step: ChatbotStep;
  isStart: boolean;
  stats?: StepStats;
  flowName?: string;
};
type StepNode = Node<StepNodeData, 'step'>;

const TYPE_ICON: Record<ChatbotStepType, React.ElementType> = {
  message: MessageSquare,
  link: Link2,
  buttons: MousePointerClick,
  list: List,
  question: HelpCircle,
  flow: FileText,
  handover: Hand,
};

const handleClass = '!h-3 !w-3 !border-2 !border-white !bg-indigo-500';

function Row({ id, children, tone = 'default' }: { id: string; children: React.ReactNode; tone?: 'default' | 'timeout' }) {
  return (
    <div
      className={`relative flex items-center justify-between rounded-md px-2 py-1 text-xs ${
        tone === 'timeout' ? 'bg-amber-50 text-amber-800' : 'bg-gray-50 text-gray-700'
      }`}
    >
      <span className="truncate pr-3">{children}</span>
      <Handle type="source" position={Position.Right} id={id} className={tone === 'timeout' ? `${handleClass} !bg-amber-500` : handleClass} />
    </div>
  );
}

const StepNodeView = memo(function StepNodeView({ data, selected }: NodeProps<StepNode>) {
  const { step, isStart, stats, flowName } = data;
  const Icon = TYPE_ICON[step.type] ?? Bot;
  return (
    <div
      // Fixed width inline: a global `.react-flow__node > div { width: 100% }` rule overrides w-64.
      style={{ width: CARD_WIDTH }}
      className={`rounded-xl border-2 bg-white shadow-sm transition-colors ${
        selected ? 'border-indigo-500' : isStart ? 'border-indigo-300' : 'border-gray-200'
      }`}
    >
      <Handle type="target" position={Position.Left} id="in" className={handleClass} />
      <div className="flex items-center gap-2 border-b px-3 py-2">
        <Icon className="h-4 w-4 shrink-0 text-indigo-600" />
        <span className="truncate text-sm font-semibold">{step.name || 'Untitled step'}</span>
        {isStart && <Star className="ml-auto h-3.5 w-3.5 shrink-0 fill-indigo-500 text-indigo-500" aria-label="First step" />}
      </div>
      <div className="space-y-1.5 px-3 py-2">
        <p className="text-[10px] font-medium uppercase tracking-wide text-gray-400">{STEP_TYPE_LABELS[step.type]}</p>
        <p className="line-clamp-2 text-xs text-gray-600">{step.text || <span className="italic text-gray-400">No text yet</span>}</p>
        {step.type === 'flow' && <p className="truncate text-xs text-indigo-700">Form: {flowName || 'not chosen'}</p>}
        {step.saveAs && <p className="truncate text-[11px] text-emerald-700">Saves to “{step.saveAs}”</p>}

        <div className="space-y-1 pt-1">
          {(step.type === 'buttons' || step.type === 'list') &&
            (step.options ?? []).map(option => (
              <Row key={option.id} id={`opt:${option.id}`}>
                {option.title || 'Untitled'}
              </Row>
            ))}
          {(step.type === 'link') && (
            <p className="flex items-center gap-1 truncate rounded-md border border-indigo-100 bg-indigo-50 px-2 py-1 text-xs font-medium text-indigo-700">
              <ExternalLink className="h-3 w-3 shrink-0" />
              {step.linkLabel || 'Button'}
            </p>
          )}
          {(step.type === 'message' || step.type === 'link' || step.type === 'question' || step.type === 'flow') && (
            <Row id="next">{step.type === 'question' ? 'After answer' : step.type === 'flow' ? 'After submit' : 'Then'}</Row>
          )}
          {WAITING_TYPES.includes(step.type) && step.timeoutMinutes != null && (
            <Row id="timeout" tone="timeout">
              <Clock className="mr-1 inline h-3 w-3" />
              No reply in {step.timeoutMinutes} min
            </Row>
          )}
        </div>
      </div>
      {stats && (
        <div className="flex gap-3 border-t px-3 py-1.5 text-[11px] text-gray-500">
          <span title="Times sent">Sent {stats.reached}</span>
          {WAITING_TYPES.includes(step.type) && <span title="Times answered">Answered {stats.answered}</span>}
          {stats.waiting > 0 && <span className="text-amber-700" title="Chats waiting here now">Waiting {stats.waiting}</span>}
          {stats.timedOut > 0 && <span title="No reply before timeout">Timed out {stats.timedOut}</span>}
        </div>
      )}
    </div>
  );
});

const nodeTypes = { step: StepNodeView };

const CARD_WIDTH = 256;
const COLUMN_GAP = CARD_WIDTH + 104;

function estimateHeight(step: ChatbotStep): number {
  const rows = (step.options?.length ?? 0) + (step.type === 'message' || step.type === 'link' || step.type === 'question' || step.type === 'flow' ? 1 : 0) + (step.type === 'link' ? 1 : 0) + (step.timeoutMinutes != null ? 1 : 0);
  return 110 + rows * 28 + (step.saveAs ? 18 : 0) + (step.type === 'flow' ? 18 : 0) + 30;
}

/** Place steps without a saved position: columns by distance from the first step. */
function autoLayout(steps: ChatbotStep[], startId: string | null): Record<string, { x: number; y: number }> {
  const level: Record<string, number> = {};
  const queue = startId ? [startId] : [];
  if (startId) level[startId] = 0;
  while (queue.length) {
    const id = queue.shift()!;
    const step = steps.find(s => s.id === id);
    if (!step) continue;
    const targets = [step.next, step.timeoutNext, ...(step.options ?? []).map(o => o.next)].filter(Boolean) as string[];
    for (const t of targets) {
      if (level[t] === undefined) {
        level[t] = level[id] + 1;
        queue.push(t);
      }
    }
  }
  // Stack cards in each column using their rough height so they never overlap.
  const nextY: Record<number, number> = {};
  const positions: Record<string, { x: number; y: number }> = {};
  const unreached = Math.max(0, ...Object.values(level)) + 1;
  for (const step of steps) {
    const col = level[step.id] ?? unreached;
    const y = nextY[col] ?? 0;
    positions[step.id] = { x: col * COLUMN_GAP, y };
    nextY[col] = y + estimateHeight(step) + 48;
  }
  return positions;
}

function buildEdges(steps: ChatbotStep[], x: Record<string, number>): Edge[] {
  const edges: Edge[] = [];
  const ids = new Set(steps.map(s => s.id));
  const add = (source: string, handle: string, target: string | null | undefined, timeout = false) => {
    if (!target || !ids.has(target)) return;
    // A link back to an earlier step (e.g. "Main menu") would cut across the whole chart: draw it muted.
    const back = (x[target] ?? 0) <= (x[source] ?? 0);
    const color = timeout ? '#f59e0b' : back ? '#a5b4fc' : '#6366f1';
    edges.push({
      id: `${source}|${handle}`,
      source,
      sourceHandle: handle,
      target,
      targetHandle: 'in',
      type: 'smoothstep',
      pathOptions: { borderRadius: 14, offset: back ? 28 : 20 },
      zIndex: back ? 0 : 1,
      markerEnd: { type: MarkerType.ArrowClosed, color, width: 16, height: 16 },
      style: { stroke: color, strokeWidth: back ? 1.25 : 1.75, ...(timeout || back ? { strokeDasharray: '6 5' } : {}) },
    } as Edge);
  };
  for (const step of steps) {
    if (step.type === 'message' || step.type === 'link' || step.type === 'question' || step.type === 'flow') add(step.id, 'next', step.next);
    for (const option of step.options ?? []) add(step.id, `opt:${option.id}`, option.next);
    if (step.timeoutMinutes != null) add(step.id, 'timeout', step.timeoutNext, true);
  }
  return edges;
}

/** Point the link behind `handle` of `step` at `target` (null clears it). */
export function setLink(step: ChatbotStep, handle: string, target: string | null): ChatbotStep {
  if (handle === 'next') return { ...step, next: target };
  if (handle === 'timeout') return { ...step, timeoutNext: target };
  if (handle.startsWith('opt:')) {
    const optionId = handle.slice(4);
    return { ...step, options: (step.options ?? []).map(o => (o.id === optionId ? { ...o, next: target } : o)) };
  }
  return step;
}

export function ChatbotCanvas({
  steps,
  startStepId,
  selectedId,
  stats,
  flowNames,
  onSelect,
  onStepsChange,
  onDeleteStep,
}: {
  steps: ChatbotStep[];
  startStepId: string | null;
  selectedId: string | null;
  stats: Record<string, StepStats>;
  flowNames: Record<string, string>;
  onSelect: (id: string | null) => void;
  onStepsChange: (update: (steps: ChatbotStep[]) => ChatbotStep[]) => void;
  onDeleteStep: (id: string) => void;
}) {
  const [nodes, setNodes, onNodesChange] = useNodesState<StepNode>([]);

  useEffect(() => {
    const auto = autoLayout(steps, startStepId);
    setNodes(current =>
      steps.map(step => {
        const existing = current.find(n => n.id === step.id);
        return {
          id: step.id,
          type: 'step' as const,
          position: step.position ?? existing?.position ?? auto[step.id],
          selected: step.id === selectedId,
          data: { step, isStart: step.id === startStepId, stats: stats[step.id], flowName: step.flowId ? flowNames[step.flowId] : undefined },
        };
      }),
    );
  }, [steps, startStepId, selectedId, stats, flowNames, setNodes]);

  const xById = useMemo(() => Object.fromEntries(nodes.map(n => [n.id, n.position.x])), [nodes]);
  const edges = useMemo(() => buildEdges(steps, xById), [steps, xById]);

  const onConnect = useCallback(
    (c: Connection) => {
      if (!c.source || !c.target || !c.sourceHandle || c.source === c.target) return;
      onStepsChange(all => all.map(s => (s.id === c.source ? setLink(s, c.sourceHandle!, c.target) : s)));
    },
    [onStepsChange],
  );

  const onEdgesDelete = useCallback(
    (deleted: Edge[]) => {
      onStepsChange(all =>
        all.map(s => deleted.filter(e => e.source === s.id).reduce((acc, e) => setLink(acc, e.sourceHandle ?? '', null), s)),
      );
    },
    [onStepsChange],
  );

  return (
    <ReactFlow
      nodes={nodes}
      edges={edges}
      nodeTypes={nodeTypes}
      onNodesChange={onNodesChange}
      onNodeDragStop={(_, node) =>
        onStepsChange(all => all.map(s => (s.id === node.id ? { ...s, position: { x: Math.round(node.position.x), y: Math.round(node.position.y) } } : s)))
      }
      onNodeClick={(_, node) => onSelect(node.id)}
      onPaneClick={() => onSelect(null)}
      onConnect={onConnect}
      onEdgesDelete={onEdgesDelete}
      onNodesDelete={deleted => deleted.forEach(n => onDeleteStep(n.id))}
      deleteKeyCode={['Backspace', 'Delete']}
      fitView
      fitViewOptions={{ padding: 0.2, maxZoom: 1 }}
      minZoom={0.3}
      // Mouse wheel scrolls the page; zoom with Ctrl+wheel, pinch, or the +/- buttons.
      zoomOnScroll={false}
      preventScrolling={false}
      proOptions={{ hideAttribution: true }}
    >
      <Background gap={20} color="#e5e7eb" />
      <Controls showInteractive={false} />
    </ReactFlow>
  );
}
