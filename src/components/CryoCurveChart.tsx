import React, { useMemo } from 'react';
import {
  EMPIRICAL_ANCHORS,
  evaluateCryoTempC,
  getReferenceDepthTempC,
} from '../engine/cryoPhysics';
import type { ProximityReading } from '../types/clinical';

interface CryoCurveChartProps {
  freezeTimeSec: number;
  inflationPct: number;
  selectedReading: ProximityReading | null;
  onScrubTime: (timeSec: number) => void;
}

const CHART_W = 460;
const CHART_H = 178;
const PAD = { left: 42, right: 16, top: 14, bottom: 26 };
const PLOT_W = CHART_W - PAD.left - PAD.right;
const PLOT_H = CHART_H - PAD.top - PAD.bottom;

const MIN_TEMP = -50;
const MAX_TEMP = 40;

function xForTime(t: number): number {
  return PAD.left + (Math.min(Math.max(t, 0), 360) / 360) * PLOT_W;
}

function yForTemp(tempC: number): number {
  const clamped = Math.min(Math.max(tempC, MIN_TEMP), MAX_TEMP);
  const ratio = (clamped - MIN_TEMP) / (MAX_TEMP - MIN_TEMP);
  return PAD.top + (1 - ratio) * PLOT_H;
}

function buildPath(depthMm: 2 | 4 | 6): string {
  const steps = 48;
  const parts: string[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = (i / steps) * 360;
    const temp = getReferenceDepthTempC(depthMm, t);
    const x = xForTime(t).toFixed(1);
    const y = yForTemp(temp).toFixed(1);
    parts.push(`${i === 0 ? 'M' : 'L'}${x},${y}`);
  }
  return parts.join(' ');
}

export const CryoCurveChart: React.FC<CryoCurveChartProps> = ({
  freezeTimeSec,
  inflationPct,
  selectedReading,
  onScrubTime,
}) => {
  const path2mm = useMemo(() => buildPath(2), []);
  const path4mm = useMemo(() => buildPath(4), []);
  const path6mm = useMemo(() => buildPath(6), []);

  const cursorX = xForTime(freezeTimeSec);
  const t2Now = evaluateCryoTempC(2, freezeTimeSec, inflationPct);
  const t4Now = evaluateCryoTempC(4, freezeTimeSec, inflationPct);
  const t6Now = evaluateCryoTempC(6, freezeTimeSec, inflationPct);

  const handlePointer = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.buttons !== 1 && e.type !== 'pointerdown') return;
    const rect = e.currentTarget.getBoundingClientRect();
    const relX = ((e.clientX - rect.left) / rect.width) * CHART_W;
    const frac = Math.min(Math.max((relX - PAD.left) / PLOT_W, 0), 1);
    onScrubTime(Math.round(frac * 360));
  };

  return (
    <div className="flex flex-col h-full">
      <div className="flex items-center justify-between gap-2 mb-1.5 text-xs">
        <span className="font-medium text-slate-200">
          Tissue Temperature vs. Freeze Time
        </span>
        <div className="flex items-center gap-3 font-mono text-[11px] tabular-nums text-slate-400">
          <span className="text-sky-400">2 mm: {t2Now.toFixed(1)}°C</span>
          <span className="text-rose-400">4 mm: {t4Now.toFixed(1)}°C</span>
          <span className="text-emerald-400">6 mm: {t6Now.toFixed(1)}°C</span>
        </div>
      </div>

      <svg
        viewBox={`0 0 ${CHART_W} ${CHART_H}`}
        className="w-full h-[168px] bg-[#070B12] border border-slate-800 rounded cursor-crosshair select-none"
        onPointerDown={handlePointer}
        onPointerMove={handlePointer}
        role="img"
        aria-label="Empirical cryo-freezing temperature curves at 2 mm, 4 mm, and 6 mm tissue depths over 0 to 360 seconds"
      >
        {/* Horizontal temperature gridlines */}
        {[-40, -20, 0, 20, 40].map((temp) => {
          const y = yForTemp(temp);
          const isZero = temp === 0;
          const isAblate = temp === -20;
          return (
            <g key={temp}>
              <line
                x1={PAD.left}
                x2={CHART_W - PAD.right}
                y1={y}
                y2={y}
                stroke={isZero ? '#475569' : isAblate ? '#0369A1' : '#1E293B'}
                strokeDasharray={isZero || isAblate ? '3 3' : undefined}
                strokeWidth={isZero ? 1.1 : 0.8}
              />
              <text
                x={PAD.left - 6}
                y={y + 3}
                textAnchor="end"
                className="fill-slate-500 font-mono"
                fontSize="9"
              >
                {temp > 0 ? `+${temp}` : temp}°
              </text>
            </g>
          );
        })}

        {/* Vertical time gridlines */}
        {[0, 60, 120, 180, 240, 300, 360].map((sec) => {
          const x = xForTime(sec);
          return (
            <g key={sec}>
              <line
                x1={x}
                x2={x}
                y1={PAD.top}
                y2={CHART_H - PAD.bottom}
                stroke={sec === 180 || sec === 360 ? '#273449' : '#131C2B'}
                strokeWidth={0.8}
              />
              <text
                x={x}
                y={CHART_H - 8}
                textAnchor="middle"
                className="fill-slate-500 font-mono"
                fontSize="9"
              >
                {sec}s
              </text>
            </g>
          );
        })}

        {/* Threshold annotations */}
        <text
          x={CHART_W - PAD.right - 2}
          y={yForTemp(0) - 3}
          textAnchor="end"
          className="fill-slate-400 font-mono"
          fontSize="8"
        >
          0°C Iceball
        </text>
        <text
          x={CHART_W - PAD.right - 2}
          y={yForTemp(-20) - 3}
          textAnchor="end"
          className="fill-sky-400 font-mono"
          fontSize="8"
        >
          -20°C Ablation
        </text>

        {/* Empirical 2 mm, 4 mm, 6 mm curves */}
        <path d={path6mm} fill="none" stroke="#10B981" strokeWidth="1.75" />
        <path d={path4mm} fill="none" stroke="#F43F5E" strokeWidth="1.75" />
        <path d={path2mm} fill="none" stroke="#38BDF8" strokeWidth="1.85" />

        {/* Empirical PDF milestone anchor squares at 180 s & 360 s */}
        {[
          { t: 180, v: EMPIRICAL_ANCHORS.d2.t180, color: '#38BDF8' },
          { t: 360, v: EMPIRICAL_ANCHORS.d2.t360, color: '#38BDF8' },
          { t: 180, v: EMPIRICAL_ANCHORS.d4.t180, color: '#F43F5E' },
          { t: 360, v: EMPIRICAL_ANCHORS.d4.t360, color: '#F43F5E' },
          { t: 180, v: EMPIRICAL_ANCHORS.d6.t180, color: '#10B981' },
          { t: 360, v: EMPIRICAL_ANCHORS.d6.t360, color: '#10B981' },
        ].map((pt, idx) => (
          <rect
            key={idx}
            x={xForTime(pt.t) - 2.5}
            y={yForTemp(pt.v) - 2.5}
            width="5"
            height="5"
            fill={pt.color}
            opacity="0.85"
          />
        ))}

        {/* Interactive live time cursor */}
        <line
          x1={cursorX}
          x2={cursorX}
          y1={PAD.top}
          y2={CHART_H - PAD.bottom}
          stroke="#E2E8F0"
          strokeWidth="1.2"
          strokeDasharray="2 2"
        />
        <circle cx={cursorX} cy={yForTemp(t2Now)} r="3.2" fill="#38BDF8" stroke="#070B12" strokeWidth="1" />
        <circle cx={cursorX} cy={yForTemp(t4Now)} r="3.2" fill="#F43F5E" stroke="#070B12" strokeWidth="1" />
        <circle cx={cursorX} cy={yForTemp(t6Now)} r="3.2" fill="#10B981" stroke="#070B12" strokeWidth="1" />

        {/* Selected organ live probe marker */}
        {selectedReading && (
          <g>
            <circle
              cx={cursorX}
              cy={yForTemp(selectedReading.estimatedTempC)}
              r="4.5"
              fill="#FACC15"
              stroke="#070B12"
              strokeWidth="1.4"
            />
          </g>
        )}
      </svg>

      <div className="flex items-center justify-between text-[11px] text-slate-400 mt-1">
        <span>
          Empirical anchors: 180s (-41.4 / -33.0 / +8.0°C) · 360s (-44.9 / -39.5 / -6.8°C)
        </span>
        {selectedReading && (
          <span className="font-mono tabular-nums text-amber-300">
            Selected: {selectedReading.distanceMm.toFixed(1)} mm ·{' '}
            {selectedReading.estimatedTempC.toFixed(1)}°C
          </span>
        )}
      </div>
    </div>
  );
};
