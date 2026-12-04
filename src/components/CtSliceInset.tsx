import React, { useEffect, useRef } from 'react';
import { Button } from '@heroui/react';
import { Minimize2, Maximize2 } from 'lucide-react';
import type { CtSliceFrame } from '../types/clinical';

interface CtSliceInsetProps {
  frame: CtSliceFrame | null;
  collapsed: boolean;
  onToggleCollapse: () => void;
}

const CANVAS_W = 264;
const CANVAS_H = 208;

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

    // Diagnostic dark radiology CT backdrop matching Graphite canvas
    ctx.fillStyle = '#101215';
    ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);

    // Subtle CT calibration reticle grid (20 mm spacing)
    const centerU = frame.axis === 'sagittal' ? 80 : 75;
    const centerV = frame.axis === 'axial' ? 84 : 122;
    const mmPerPx = 1.12;

    const toPxX = (u: number) => CANVAS_W * 0.5 + (u - centerU) / mmPerPx;
    const toPxY = (v: number) => CANVAS_H * 0.5 - (v - centerV) / mmPerPx;

    ctx.strokeStyle = 'rgba(236, 238, 242, 0.08)';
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

    // Hounsfield-style grayscale organ contours + crisp edge highlights
    for (const contour of frame.organContours) {
      const segs = contour.segments;
      if (segs.length < 4) continue;

      const lum = contour.ctIntensity;
      const isHollow =
        contour.organId === 'stomach' || contour.organId === 'esophagus';
      const isNerve =
        contour.organId === 'vagus_anterior' ||
        contour.organId === 'vagus_posterior' ||
        contour.organId === 'phrenic_l';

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

    // Proximal anchoring balloon cross-section (warm silicone outline)
    if (frame.anchorCrossSectionValid) {
      const ax = toPxX(frame.anchorCenterUV[0]);
      const ay = toPxY(frame.anchorCenterUV[1]);
      const arx = Math.max(frame.anchorRadiusUV[0] / mmPerPx, 1.5);
      const ary = Math.max(frame.anchorRadiusUV[1] / mmPerPx, 1.5);
      ctx.fillStyle = 'rgba(216, 199, 168, 0.22)';
      ctx.strokeStyle = '#E5B869';
      ctx.lineWidth = 1.4;
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.ellipse(ax, ay, arx, ary, -frame.anchorAngleRad, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    // Distal oblate cryo-balloon cross-section + exact 2 mm, 4 mm, and 6 mm cryo zones
    if (frame.balloonCrossSectionValid) {
      const bx = toPxX(frame.balloonCenterUV[0]);
      const by = toPxY(frame.balloonCenterUV[1]);
      const rxPx = frame.balloonRadiusUV[0] / mmPerPx;
      const ryPx = frame.balloonRadiusUV[1] / mmPerPx;
      const rotCanvas = -frame.balloonAngleRad;

      const r6x = rxPx + 6 / mmPerPx;
      const r6y = ryPx + 6 / mmPerPx;
      ctx.strokeStyle =
        frame.freezeTimeSec >= 240
          ? 'rgba(244, 63, 94, 0.85)'
          : 'rgba(16, 185, 129, 0.72)';
      ctx.lineWidth = 1.1;
      ctx.setLineDash([3, 2]);
      ctx.beginPath();
      ctx.ellipse(bx, by, r6x, r6y, rotCanvas, 0, Math.PI * 2);
      ctx.stroke();

      const r4x = rxPx + 4 / mmPerPx;
      const r4y = ryPx + 4 / mmPerPx;
      ctx.strokeStyle = 'rgba(251, 113, 133, 0.82)';
      ctx.lineWidth = 1.15;
      ctx.setLineDash([2, 2]);
      ctx.beginPath();
      ctx.ellipse(bx, by, r4x, r4y, rotCanvas, 0, Math.PI * 2);
      ctx.stroke();

      const r2x = rxPx + 2 / mmPerPx;
      const r2y = ryPx + 2 / mmPerPx;
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.92)';
      ctx.lineWidth = 1.3;
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.ellipse(bx, by, r2x, r2y, rotCanvas, 0, Math.PI * 2);
      ctx.stroke();

      ctx.fillStyle = 'rgba(56, 189, 248, 0.24)';
      ctx.strokeStyle = '#BAE6FD';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.ellipse(
        bx,
        by,
        Math.max(rxPx, 1.5),
        Math.max(ryPx, 1.5),
        rotCanvas,
        0,
        Math.PI * 2,
      );
      ctx.fill();
      ctx.stroke();
    }

    // Standard Radiology Orientation Markers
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

    // 20 mm Calibrated Scale Bar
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
    <div className="absolute top-3 right-3 z-20 bg-surface border border-border rounded-[10px] shadow-lg overflow-hidden w-[274px]">
      <div className="flex items-center justify-between px-2.5 py-1.5 border-b border-border bg-surface-secondary">
        <span className="font-mono text-[11px] font-medium text-accent tabular-nums">
          {axisLabel}
        </span>
        <Button
          size="sm"
          variant="ghost"
          isIconOnly
          className="w-6 h-6 min-w-0 text-muted hover:text-foreground"
          onPress={onToggleCollapse}
          aria-label={collapsed ? 'Expand 2D CT view' : 'Collapse 2D CT view'}
        >
          {collapsed ? (
            <Maximize2 className="w-3.5 h-3.5" />
          ) : (
            <Minimize2 className="w-3.5 h-3.5" />
          )}
        </Button>
      </div>

      {!collapsed && (
        <div className="p-1.5 bg-surface">
          <canvas
            ref={canvasRef}
            width={CANVAS_W}
            height={CANVAS_H}
            className="w-full h-auto block rounded-xs border border-border"
          />
          <div className="flex items-center justify-between text-[10px] font-mono text-muted mt-1 px-0.5 tabular-nums">
            <span className="text-accent">— 2 mm</span>
            <span className="text-danger">⋯ 4 mm</span>
            <span
              className={
                frame.freezeTimeSec >= 240 ? 'text-danger' : 'text-success'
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
