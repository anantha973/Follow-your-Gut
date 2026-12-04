import React, { useEffect, useRef } from 'react';
import { Minimize2, Maximize2 } from 'lucide-react';
import type { CtSliceFrame } from '../types/clinical';

interface CtSliceInsetProps {
  frame: CtSliceFrame | null;
  collapsed: boolean;
  onToggleCollapse: () => void;
}

const CANVAS_W = 272;
const CANVAS_H = 216;

export const CtSliceInset: React.FC<CtSliceInsetProps> = ({
  frame,
  collapsed,
  onToggleCollapse,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (!frame || collapsed) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    // Dark radiology CT air backdrop
    ctx.fillStyle = '#04060A';
    ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);

    // Subtle CT calibration reticle grid (20 mm spacing)
    const centerU = frame.axis === 'sagittal' ? 80 : 75;
    const centerV = frame.axis === 'axial' ? 84 : 122;
    const mmPerPx = 1.08; // ~294 mm horizontal FOV across 272 px

    const toPxX = (u: number) => CANVAS_W * 0.5 + (u - centerU) / mmPerPx;
    const toPxY = (v: number) =>
      frame.axis === 'axial'
        ? CANVAS_H * 0.5 - (v - centerV) / mmPerPx // Anterior (+Z) at top (standard CT orientation!)
        : CANVAS_H * 0.5 - (v - centerV) / mmPerPx; // Superior (+Y) at top (standard coronal/sagittal CT!)

    ctx.strokeStyle = 'rgba(30, 41, 59, 0.55)';
    ctx.lineWidth = 0.75;
    for (let u = -80; u <= 240; u += 20) {
      const x = toPxX(u);
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, CANVAS_H);
      ctx.stroke();
    }
    for (let v = -20; v <= 240; v += 20) {
      const y = toPxY(v);
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(CANVAS_W, y);
      ctx.stroke();
    }

    // Draw Hounsfield-style grayscale solid organ slices + crisp anatomical edge highlights
    for (const contour of frame.organContours) {
      const segs = contour.segments;
      if (segs.length < 4) continue;

      const lum = contour.ctIntensity;
      const isHollow = contour.organId === 'stomach' || contour.organId === 'esophagus';
      const isNerve =
        contour.organId === 'vagus_anterior' ||
        contour.organId === 'vagus_posterior' ||
        contour.organId === 'phrenic_l';

      // Solid soft-tissue parenchyma fill (centroid fan for solid organs)
      if (!isHollow && !isNerve && segs.length >= 12) {
        let sx = 0;
        let sy = 0;
        let cnt = 0;
        for (let i = 0; i < segs.length; i += 4) {
          sx += toPxX(segs[i]) + toPxX(segs[i + 2]);
          sy += toPxY(segs[i + 1]) + toPxY(segs[i + 3]);
          cnt += 2;
        }
        const cx = sx / cnt;
        const cy = sy / cnt;
        ctx.fillStyle = `rgba(${lum}, ${lum}, ${Math.min(255, lum + 8)}, 0.42)`;
        ctx.beginPath();
        for (let i = 0; i < segs.length; i += 4) {
          ctx.moveTo(cx, cy);
          ctx.lineTo(toPxX(segs[i]), toPxY(segs[i + 1]));
          ctx.lineTo(toPxX(segs[i + 2]), toPxY(segs[i + 3]));
          ctx.closePath();
        }
        ctx.fill();
      }

      // Crisp CT parenchymal outline (with subtle color cue for nerves & organs)
      ctx.strokeStyle = isNerve
        ? contour.colorHex
        : `rgba(${Math.min(255, lum + 35)}, ${Math.min(255, lum + 38)}, ${Math.min(255, lum + 44)}, 0.92)`;
      ctx.lineWidth = isNerve ? 2.4 : isHollow ? 1.8 : 1.35;
      ctx.beginPath();
      for (let i = 0; i < segs.length; i += 4) {
        ctx.moveTo(toPxX(segs[i]), toPxY(segs[i + 1]));
        ctx.lineTo(toPxX(segs[i + 2]), toPxY(segs[i + 3]));
      }
      ctx.stroke();
    }

    // Draw 4x4 cm Balloon cross-section + exact 2 mm, 4 mm, and 6 mm cryo zones
    if (frame.balloonCrossSectionValid) {
      const bx = toPxX(frame.balloonCenterUV[0]);
      const by = toPxY(frame.balloonCenterUV[1]);
      const rxPx = frame.balloonRadiusUV[0] / mmPerPx;
      const ryPx = frame.balloonRadiusUV[1] / mmPerPx;

      // 6 mm outer thermal drop-off reference ring (emerald/amber)
      const r6x = rxPx + 6 / mmPerPx;
      const r6y = ryPx + 6 / mmPerPx;
      ctx.strokeStyle =
        frame.freezeTimeSec >= 240
          ? 'rgba(244, 63, 94, 0.85)'
          : 'rgba(16, 185, 129, 0.72)';
      ctx.lineWidth = 1.1;
      ctx.setLineDash([3, 2]);
      ctx.beginPath();
      ctx.ellipse(bx, by, r6x, r6y, 0, 0, Math.PI * 2);
      ctx.stroke();

      // 4 mm intermediate ablation ring (rose)
      const r4x = rxPx + 4 / mmPerPx;
      const r4y = ryPx + 4 / mmPerPx;
      ctx.strokeStyle = 'rgba(251, 113, 133, 0.82)';
      ctx.lineWidth = 1.15;
      ctx.setLineDash([2, 2]);
      ctx.beginPath();
      ctx.ellipse(bx, by, r4x, r4y, 0, 0, Math.PI * 2);
      ctx.stroke();

      // 2 mm lethal core ring (sky cyan)
      const r2x = rxPx + 2 / mmPerPx;
      const r2y = ryPx + 2 / mmPerPx;
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.92)';
      ctx.lineWidth = 1.3;
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.ellipse(bx, by, r2x, r2y, 0, 0, Math.PI * 2);
      ctx.stroke();

      // Balloon lumen fill & contour
      ctx.fillStyle = 'rgba(56, 189, 248, 0.24)';
      ctx.strokeStyle = '#BAE6FD';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.ellipse(bx, by, Math.max(rxPx, 1.5), Math.max(ryPx, 1.5), 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    // Standard Radiology Orientation Markers (A/P/R/L or S/I/R/L)
    ctx.fillStyle = '#94A3B8';
    ctx.font = '600 10px "IBM Plex Mono", monospace';
    ctx.textAlign = 'center';
    if (frame.axis === 'axial') {
      ctx.fillText('A', CANVAS_W / 2, 12);
      ctx.fillText('P', CANVAS_W / 2, CANVAS_H - 6);
      ctx.textAlign = 'left';
      ctx.fillText('R', 6, CANVAS_H / 2 + 3);
      ctx.textAlign = 'right';
      ctx.fillText('L', CANVAS_W - 6, CANVAS_H / 2 + 3);
    } else if (frame.axis === 'coronal') {
      ctx.fillText('S', CANVAS_W / 2, 12);
      ctx.fillText('I', CANVAS_W / 2, CANVAS_H - 6);
      ctx.textAlign = 'left';
      ctx.fillText('R', 6, CANVAS_H / 2 + 3);
      ctx.textAlign = 'right';
      ctx.fillText('L', CANVAS_W - 6, CANVAS_H / 2 + 3);
    } else {
      ctx.fillText('S', CANVAS_W / 2, 12);
      ctx.fillText('I', CANVAS_W / 2, CANVAS_H - 6);
      ctx.textAlign = 'left';
      ctx.fillText('P', 6, CANVAS_H / 2 + 3);
      ctx.textAlign = 'right';
      ctx.fillText('A', CANVAS_W - 6, CANVAS_H / 2 + 3);
    }

    // 20 mm Calibrated Scale Bar (bottom-left)
    const barPx = 20 / mmPerPx;
    ctx.strokeStyle = '#CBD5E1';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(10, CANVAS_H - 12);
    ctx.lineTo(10 + barPx, CANVAS_H - 12);
    ctx.stroke();
    ctx.fillStyle = '#CBD5E1';
    ctx.font = '500 9px "IBM Plex Mono", monospace';
    ctx.textAlign = 'left';
    ctx.fillText('20 mm', 10, CANVAS_H - 16);
  }, [frame, collapsed]);

  if (!frame || frame.axis === 'none') return null;

  const axisLabel =
    frame.axis === 'axial'
      ? `Axial CT · Y=${frame.positionMm.toFixed(0)} mm`
      : frame.axis === 'coronal'
        ? `Coronal CT · Z=${frame.positionMm.toFixed(0)} mm`
        : `Sagittal CT · X=${frame.positionMm.toFixed(0)} mm`;

  return (
    <div className="fixed top-14 right-4 z-25 bg-[#0A0F1A]/96 border border-slate-800 rounded-md shadow-xl overflow-hidden w-[282px]">
      <div className="flex items-center justify-between px-2.5 py-1.5 border-b border-slate-800 bg-[#070B12]">
        <span className="font-mono text-[11px] font-medium text-sky-300 tabular-nums">
          {axisLabel}
        </span>
        <button
          type="button"
          onClick={onToggleCollapse}
          className="p-0.5 text-slate-400 hover:text-slate-100 cursor-pointer"
          aria-label={collapsed ? 'Expand 2D CT view' : 'Collapse 2D CT view'}
        >
          {collapsed ? (
            <Maximize2 className="w-3.5 h-3.5" />
          ) : (
            <Minimize2 className="w-3.5 h-3.5" />
          )}
        </button>
      </div>

      {!collapsed && (
        <div className="p-1.5">
          <canvas
            ref={canvasRef}
            width={CANVAS_W}
            height={CANVAS_H}
            className="w-full h-auto block rounded-xs border border-slate-800/80"
          />
          <div className="flex items-center justify-between text-[10px] font-mono text-slate-400 mt-1 px-0.5">
            <span className="text-sky-400">— 2 mm</span>
            <span className="text-rose-400">⋯ 4 mm</span>
            <span
              className={
                frame.freezeTimeSec >= 240 ? 'text-rose-400' : 'text-emerald-400'
              }
            >
              -- 6 mm
            </span>
            <span>{frame.organContours.length} organs</span>
          </div>
        </div>
      )}
    </div>
  );
};
