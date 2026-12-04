import React, { useMemo, useState } from 'react';
import { Button, Modal, Separator } from '@heroui/react';
import { Check, Copy, Download, FileJson } from 'lucide-react';
import type { TelemetrySnapshot } from '../types/clinical';

interface ClinicalReportModalProps {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  telemetry: TelemetrySnapshot;
}

export const ClinicalReportModal: React.FC<ClinicalReportModalProps> = ({
  isOpen,
  onOpenChange,
  telemetry,
}) => {
  const [copied, setCopied] = useState(false);

  const jsonPayload = useMemo(
    () => JSON.stringify(telemetry, null, 2),
    [telemetry],
  );

  const statusMeta =
    telemetry.overallStatus === 'danger'
      ? { glyph: '✖', label: 'Off-Target Thermal Risk', cls: 'text-danger' }
      : telemetry.overallStatus === 'caution'
        ? { glyph: '▲', label: 'Proximity Caution', cls: 'text-warning' }
        : { glyph: '●', label: 'Optimal Clearance', cls: 'text-success' };

  const handleCopyJson = async () => {
    try {
      await navigator.clipboard.writeText(jsonPayload);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Fallback ignored if clipboard blocked in iframe
    }
  };

  const handleDownloadJson = () => {
    const blob = new Blob([jsonPayload], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `sedivention-blizzard-${telemetry.cohort.id}-${telemetry.catheter.freezeTimeSec}s.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <Modal.Backdrop isOpen={isOpen} onOpenChange={onOpenChange}>
      <Modal.Container size="lg" placement="center">
        <Modal.Dialog className="bg-surface text-foreground border border-border max-h-[88vh] flex flex-col">
          <Modal.CloseTrigger />
          <Modal.Header className="pb-3 border-b border-border">
            <div className="flex items-center gap-2">
              <FileJson className="w-4 h-4 text-accent shrink-0" />
              <Modal.Heading className="text-sm font-semibold text-foreground">
                Clinical Report &amp; Live Telemetry Export
              </Modal.Heading>
            </div>
            <p className="text-xs text-muted mt-1">
              {telemetry.activeAnatomyModel} · {telemetry.cohort.name} ·{' '}
              <span className={`font-medium ${statusMeta.cls}`}>
                {statusMeta.glyph} {statusMeta.label}
              </span>
            </p>
          </Modal.Header>

          <Modal.Body className="py-4 space-y-4 overflow-y-auto clinical-scroll">
            {/* Deterministic Key Metrics */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 p-3 rounded-md border border-border bg-surface-secondary">
              <div>
                <div className="text-[10px] uppercase tracking-wider text-muted">
                  Balloon
                </div>
                <div className="font-mono text-xs font-semibold tabular-nums text-foreground mt-0.5">
                  {telemetry.catheter.balloonDiameterMm}×
                  {telemetry.catheter.balloonLengthMm} mm
                </div>
                <div className="font-mono text-[10px] text-muted tabular-nums">
                  {telemetry.catheter.inflationPct}% inflated
                </div>
              </div>
              <div>
                <div className="text-[10px] uppercase tracking-wider text-muted">
                  Lumen Margin
                </div>
                <div className="font-mono text-xs font-semibold tabular-nums text-foreground mt-0.5">
                  {telemetry.targetMetrics.lumenMarginMm >= 0 ? '+' : ''}
                  {telemetry.targetMetrics.lumenMarginMm.toFixed(1)} mm
                </div>
                <div className="text-[10px] text-muted capitalize">
                  {telemetry.targetMetrics.lumenContainment.replace('_', ' ')}
                </div>
              </div>
              <div>
                <div className="text-[10px] uppercase tracking-wider text-muted">
                  Vagal Coverage
                </div>
                <div className="font-mono text-xs font-semibold tabular-nums text-accent mt-0.5">
                  {telemetry.targetMetrics.vagalCoveragePct}%
                </div>
                <div className="font-mono text-[10px] text-muted tabular-nums">
                  {telemetry.targetMetrics.meanBandTempC.toFixed(1)}°C mean
                </div>
              </div>
              <div>
                <div className="text-[10px] uppercase tracking-wider text-muted">
                  Freeze / 0°C Front
                </div>
                <div className="font-mono text-xs font-semibold tabular-nums text-foreground mt-0.5">
                  {telemetry.catheter.freezeTimeSec} s
                </div>
                <div className="font-mono text-[10px] text-muted tabular-nums">
                  r₀ = {telemetry.isothermsMm.r0C.toFixed(1)} mm
                </div>
              </div>
            </div>

            {/* Deterministic Clinical Assessment Summary */}
            <div className="space-y-1.5">
              <h3 className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                Clinical Assessment Summary
              </h3>
              <ul className="space-y-1.5 text-xs leading-relaxed text-foreground">
                {telemetry.summaryBullets.map((bullet, idx) => (
                  <li
                    key={idx}
                    className="px-3 py-2 rounded-md border border-border bg-surface-secondary/60"
                  >
                    {bullet}
                  </li>
                ))}
              </ul>
            </div>

            <Separator />

            {/* Live Structured JSON Telemetry */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                  Structured Telemetry Payload
                </h3>
                <span className="font-mono text-[10px] text-muted">
                  window.__BLIZZARD_TELEMETRY__
                </span>
              </div>
              <pre className="max-h-56 overflow-auto clinical-scroll p-3 rounded-md border border-border bg-surface-secondary font-mono text-[11px] leading-relaxed text-foreground">
                {jsonPayload}
              </pre>
            </div>
          </Modal.Body>

          <Modal.Footer className="pt-3 border-t border-border flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Button size="sm" variant="outline" onPress={handleCopyJson}>
                {copied ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-success" />
                    Copied JSON
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    Copy JSON
                  </>
                )}
              </Button>
              <Button size="sm" variant="primary" onPress={handleDownloadJson}>
                <Download className="w-3.5 h-3.5" />
                Export JSON
              </Button>
            </div>
            <Button
              size="sm"
              variant="secondary"
              onPress={() => onOpenChange(false)}
            >
              Close
            </Button>
          </Modal.Footer>
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
};
