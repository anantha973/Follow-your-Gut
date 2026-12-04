import React, { useMemo } from 'react';
import {
  EMPIRICAL_ANCHORS,
  evaluateCryoTempC,
  getReferenceDepthTempC,
} from '../engine/cryoPhysics';
import type { ProximityReading, ThemeMode } from '../types/clinical';

interface CryoCurveChartProps {
  freezeTimeSec: number;
  inflationPct: number;
  selectedReading: ProximityReading | null;
  theme: ThemeMode;
  onScrubTime: (timeSec: number) => void;
}

const CHART_W = 300;
const CHART_H = 166;
const PAD = { left: 36, right: 12, top: 14, bottom: 24 };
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
  theme,
  onScrubTime,
}) => {
  const path2mm = useMemo(() => buildPath(2), []);
  const path4mm = useMemo(() => buildPath(4), []);
  const path6mm = useMemo(() => buildPath(6), []);

  const cursorX = xForTime(freezeTimeSec);
  const t2Now = evaluateCryoTempC(2, freezeTimeSec, inflationPct);
  const t4Now = evaluateCryoTempC(4, freezeTimeSec, inflationPct);
  const t6Now = evaluateCryoTempC(6, freezeTimeSec, inflationPct);

  const isDark = theme === 'dark';

  const palette = isDark
    ? {
        bg: '#0D131D',
        grid: '#1C2738',
        gridMajor: '#2A3950',
        zeroLine: '#64748B',
        ablateLine: '#0284C7',
        axisText: '#8E9CB2',
        zeroText: '#94A3B8',
        ablateText: '#38BDF8',
        cursor: '#E2E8F0',
        dotStroke: '#0D131D',
        c2: '#38BDF8',
        c4: '#F43F5E',
        c6: '#10B981',
        probe: '#FACC15',
      }
    : {
        bg: '#F8FAFC',
        grid: '#E2E8F0',
        gridMajor: '#CBD5E1',
        zeroLine: '#64748B',
        ablateLine: '#0284C7',
        axisText: '#64748B',
        zeroText: '#475569',
        ablateText: '#0369A1',
        cursor: '#0F172A',
        dotStroke: '#FFFFFF',
        c2: '#0284C7',
        c4: '#DC2626',
        c6: '#059669',
        probe: '#D97706',
      };

  const handlePointer = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.buttons !== 1 && e.type !== 'pointerdown') return;
    const rect = e.currentTarget.getBoundingClientRect();
    const relX = ((e.clientX - rect.left) / rect.width) * CHART_W;
    const frac = Math.min(Math.max((relX - PAD.left) / PLOT_W, 0), 1);
    onScrubTime(Math.round(frac * 360));
  };

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between gap-2 font-mono text-[11px] tabular-nums">
        <span style={{ color: palette.c2 }}>2 mm: {t2Now.toFixed(1)}°C</span>
        <span style={{ color: palette.c4 }}>4 mm: {t4Now.toFixed(1)}°C</span>
        <span style={{ color: palette.c6 }}>6 mm: {t6Now.toFixed(1)}°C</span>
      </div>

      <svg
        viewBox={`0 0 ${CHART_W} ${CHART_H}`}
        className="w-full h-[156px] rounded-md border border-border cursor-crosshair select-none"
        style={{ backgroundColor: palette.bg }}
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
                stroke={
                  isZero
                    ? palette.zeroLine
                    : isAblate
                      ? palette.ablateLine
                      : palette.grid
                }
                strokeDasharray={isZero || isAblate ? '3 3' : undefined}
                strokeWidth={isZero ? 1.1 : 0.75}
              />
              <text
                x={PAD.left - 5}
                y={y + 3}
                textAnchor="end"
                fill={palette.axisText}
                className="font-mono"
                fontSize="8.5"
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
                stroke={sec === 180 || sec === 360 ? palette.gridMajor : palette.grid}
                strokeWidth={0.75}
              />
              <text
                x={x}
                y={CHART_H - 7}
                textAnchor="middle"
                fill={palette.axisText}
                className="font-mono"
                fontSize="8.5"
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
          fill={palette.zeroText}
          className="font-mono"
          fontSize="7.5"
        >
          0°C Iceball
        </text>
        <text
          x={CHART_W - PAD.right - 2}
          y={yForTemp(-20) - 3}
          textAnchor="end"
          fill={palette.ablateText}
          className="font-mono"
          fontSize="7.5"
        >
          -20°C Ablation
        </text>

        {/* Empirical 2 mm, 4 mm, 6 mm curves */}
        <path d={path6mm} fill="none" stroke={palette.c6} strokeWidth="1.65" />
        <path d={path4mm} fill="none" stroke={palette.c4} strokeWidth="1.65" />
        <path d={path2mm} fill="none" stroke={palette.c2} strokeWidth="1.75" />

        {/* Empirical milestone anchor squares at 180 s & 360 s */}
        {[
          { t: 180, v: EMPIRICAL_ANCHORS.d2.t180, color: palette.c2 },
          { t: 360, v: EMPIRICAL_ANCHORS.d2.t360, color: palette.c2 },
          { t: 180, v: EMPIRICAL_ANCHORS.d4.t180, color: palette.c4 },
          { t: 360, v: EMPIRICAL_ANCHORS.d4.t360, color: palette.c4 },
          { t: 180, v: EMPIRICAL_ANCHORS.d6.t180, color: palette.c6 },
          { t: 360, v: EMPIRICAL_ANCHORS.d6.t360, color: palette.c6 },
        ].map((pt, idx) => (
          <rect
            key={idx}
            x={xForTime(pt.t) - 2}
            y={yForTemp(pt.v) - 2}
            width="4"
            height="4"
            fill={pt.color}
            opacity="0.9"
          />
        ))}

        {/* Interactive live time cursor */}
        <line
          x1={cursorX}
          x2={cursorX}
          y1={PAD.top}
          y2={CHART_H - PAD.bottom}
          stroke={palette.cursor}
          strokeWidth="1.1"
          strokeDasharray="2 2"
        />
        <circle
          cx={cursorX}
          cy={yForTemp(t2Now)}
          r="3"
          fill={palette.c2}
          stroke={palette.dotStroke}
          strokeWidth="1"
        />
        <circle
          cx={cursorX}
          cy={yForTemp(t4Now)}
          r="3"
          fill={palette.c4}
          stroke={palette.dotStroke}
          strokeWidth="1"
        />
        <circle
          cx={cursorX}
          cy={yForTemp(t6Now)}
          r="3"
          fill={palette.c6}
          stroke={palette.dotStroke}
          strokeWidth="1"
        />

        {/* Selected organ live probe marker */}
        {selectedReading && (
          <circle
            cx={cursorX}
            cy={yForTemp(selectedReading.estimatedTempC)}
            r="4.2"
            fill={palette.probe}
            stroke={palette.dotStroke}
            strokeWidth="1.3"
          />
        )}
      </svg>

      <div className="flex flex-col gap-0.5 text-[10px] text-muted">
        <span className="font-mono tabular-nums">
          Anchors · 180s (-41.4 / -33.0 / +8.0°C) · 360s (-44.9 / -39.5 / -6.8°C)
        </span>
        {selectedReading && (
          <span className="font-mono tabular-nums text-warning">
            Selected probe: {selectedReading.distanceMm.toFixed(1)} mm ·{' '}
            {selectedReading.estimatedTempC.toFixed(1)}°C
          </span>
        )}
      </div>
    </div>
  );
};
