import React, { useMemo, useState } from 'react';
import { Button, Disclosure, Separator, Tabs } from '@heroui/react';
import { Activity, ChevronDown, FileJson, X } from 'lucide-react';
import type {
  DistanceFilter,
  LumenContainmentInfo,
  OrganControlState,
  OrganId,
  ProximityReading,
  RiskZone,
  ThemeMode,
  VagalCoverageInfo,
} from '../types/clinical';
import { CryoCurveChart } from './CryoCurveChart';

interface RightInsightsRailProps {
  readings: ProximityReading[];
  organControls: Record<OrganId, OrganControlState>;
  containment: LumenContainmentInfo;
  vagalCoverage: VagalCoverageInfo;
  selectedOrganId: OrganId | null;
  onSelectOrgan: (id: OrganId | null) => void;
  freezeTimeSec: number;
  inflationPct: number;
  theme: ThemeMode;
  onScrubTime: (timeSec: number) => void;
  onOpenReportModal: () => void;
}

interface ZoneDisplay {
  glyph: string;
  label: string;
  textClass: string;
}

function getZoneDisplay(zone: RiskZone): ZoneDisplay {
  switch (zone) {
    case 'target_ablated':
      return { glyph: '◆', label: 'Ablated', textClass: 'text-accent' };
    case 'target_cooling':
      return { glyph: '◆', label: 'In zone', textClass: 'text-accent' };
    case 'target_missed':
      return { glyph: '▲', label: 'Off target', textClass: 'text-warning' };
    case 'danger':
      return { glyph: '✖', label: 'Danger', textClass: 'text-danger' };
    case 'caution':
      return { glyph: '▲', label: 'Caution', textClass: 'text-warning' };
    case 'safe':
    default:
      return { glyph: '●', label: 'Safe', textClass: 'text-success' };
  }
}

function getTempTextClass(tempC: number): string {
  if (tempC <= -20) return 'text-accent font-semibold';
  if (tempC <= 0) return 'text-accent';
  if (tempC <= 22) return 'text-warning';
  return 'text-muted';
}

export const RightInsightsRail: React.FC<RightInsightsRailProps> = ({
  readings,
  organControls,
  containment,
  vagalCoverage,
  selectedOrganId,
  onSelectOrgan,
  freezeTimeSec,
  inflationPct,
  theme,
  onScrubTime,
  onOpenReportModal,
}) => {
  const [filter, setFilter] = useState<DistanceFilter>('all');
  const [curveOpen, setCurveOpen] = useState(false);
  const [vesselsExpanded, setVesselsExpanded] = useState(false);

  const closestOffTarget = useMemo(() => {
    const offTarget = readings
      .filter((r) => r.category !== 'target_nerve')
      .sort((a, b) => a.distanceMm - b.distanceMm);
    return offTarget[0] ?? null;
  }, [readings]);

  const atRiskCount = useMemo(
    () =>
      readings.filter(
        (r) =>
          r.zone === 'danger' ||
          r.zone === 'caution' ||
          r.zone === 'target_missed',
      ).length,
    [readings],
  );

  const filteredReadings = useMemo(() => {
    return readings.filter((r) => {
      if (filter === 'within_5cm') return r.within5Cm;
      if (filter === 'at_risk') {
        return (
          r.zone === 'danger' ||
          r.zone === 'caution' ||
          r.zone === 'target_missed'
        );
      }
      return true;
    });
  }, [readings, filter]);

  const groups = useMemo(() => {
    const sortByDist = (a: ProximityReading, b: ProximityReading) =>
      a.distanceMm - b.distanceMm;

    return [
      {
        key: 'targets',
        title: 'Target nerves',
        items: filteredReadings
          .filter((r) => r.category === 'target_nerve')
          .sort(sortByDist),
      },
      {
        key: 'organs_vessels',
        title: 'Organs & blood vessels',
        items: filteredReadings
          .filter(
            (r) => r.category === 'risk_organ' || r.category === 'risk_vessel',
          )
          .sort(sortByDist),
      },
      {
        key: 'off_target_nerves',
        title: 'Off-target nerves',
        items: filteredReadings
          .filter((r) => r.category === 'risk_nerve')
          .sort(sortByDist),
      },
    ].filter((g) => g.items.length > 0);
  }, [filteredReadings]);

  const selectedReading = useMemo(
    () => readings.find((r) => r.id === selectedOrganId) ?? null,
    [readings, selectedOrganId],
  );

  const selectedControl = selectedReading
    ? organControls[selectedReading.id]
    : null;

  const containmentDisplay =
    containment.status === 'outside_lumen'
      ? { glyph: '✖', label: 'Outside', cls: 'text-danger' }
      : containment.status === 'wall_margin'
        ? { glyph: '▲', label: 'Margin', cls: 'text-warning' }
        : { glyph: '●', label: 'Contained', cls: 'text-success' };

  return (
    <div className="clinical-rail flex flex-col h-full bg-surface text-foreground">
      {/* Compact Unboxed Clinical Summary Strip */}
      <div className="shrink-0 px-4 pt-3.5 pb-3 border-b border-border space-y-3">
        <div className="grid grid-cols-3 divide-x divide-border text-left">
          <div className="pr-2.5">
            <div className="text-[11px] font-medium text-muted">Lumen</div>
            <div
              className={`text-xs font-semibold mt-0.5 whitespace-nowrap ${containmentDisplay.cls}`}
            >
              {containmentDisplay.glyph} {containmentDisplay.label}
            </div>
            <div className="font-mono text-[10px] tabular-nums text-muted mt-0.5">
              {containment.marginMm >= 0 ? '+' : ''}
              {containment.marginMm.toFixed(1)} mm
            </div>
          </div>

          <div className="px-2.5">
            <div className="text-[11px] font-medium text-muted">
              Closest risk
            </div>
            <div
              className={`font-mono text-sm font-semibold tabular-nums leading-tight mt-0.5 ${
                closestOffTarget
                  ? getZoneDisplay(closestOffTarget.zone).textClass
                  : 'text-foreground'
              }`}
            >
              {closestOffTarget
                ? `${closestOffTarget.distanceMm.toFixed(1)} mm`
                : '—'}
            </div>
            <div className="text-[10px] text-muted truncate mt-0.5">
              {closestOffTarget
                ? organControls[closestOffTarget.id]?.shortLabel ??
                  closestOffTarget.label
                : 'No data'}
            </div>
            {closestOffTarget && (
              <div
                className={`font-mono text-[10px] tabular-nums ${getTempTextClass(
                  closestOffTarget.estimatedTempC,
                )}`}
              >
                {closestOffTarget.estimatedTempC.toFixed(1)}°C
              </div>
            )}
          </div>

          <div className="pl-2.5">
            <div className="text-[11px] font-medium text-muted">Vagal zone</div>
            <div className="font-mono text-sm font-semibold tabular-nums leading-tight mt-0.5 text-accent">
              {vagalCoverage.coveragePct}%
            </div>
            <div className="font-mono text-[10px] tabular-nums text-muted mt-0.5">
              {vagalCoverage.meanBandTempC.toFixed(1)}°C avg
            </div>
          </div>
        </div>

        {/* Proximity Filter Tabs */}
        <Tabs
          className="clinical-tabs clinical-tabs--grid clinical-tabs--cols-3"
          selectedKey={filter}
          onSelectionChange={(key) => setFilter(String(key) as DistanceFilter)}
        >
          <Tabs.ListContainer>
            <Tabs.List aria-label="Filter anatomical proximity list">
              <Tabs.Tab id="all">
                All ({readings.length})
                <Tabs.Indicator />
              </Tabs.Tab>
              <Tabs.Tab id="within_5cm">
                ≤ 50 mm
                <Tabs.Indicator />
              </Tabs.Tab>
              <Tabs.Tab id="at_risk">
                At risk ({atRiskCount})
                <Tabs.Indicator />
              </Tabs.Tab>
            </Tabs.List>
          </Tabs.ListContainer>
        </Tabs>
      </div>

      {/* Primary Focal Area: Surface-to-Surface Distance Table */}
      <div className="flex-1 overflow-y-auto clinical-scroll px-3.5 py-3 space-y-3.5">
        <div className="grid grid-cols-[minmax(0,1fr)_56px_50px_64px] items-center gap-1.5 text-[11px] font-medium text-muted px-[11px]">
          <span>Structure</span>
          <span className="text-right">Dist.</span>
          <span className="text-right">Temp</span>
          <span className="text-right">Status</span>
        </div>

        {groups.length === 0 ? (
          <div className="py-8 text-center text-xs text-muted border border-dashed border-border rounded-[8px]">
            No structures match the active proximity filter.
          </div>
        ) : (
          groups.map((group) => (
            <div key={group.key} className="space-y-1.5">
              <div className="px-1 text-[11px] font-medium text-muted">
                {group.title}
              </div>
              <div className="divide-y divide-border border border-border rounded-[8px] overflow-hidden bg-surface">
                {group.items.map((reading) => {
                  const zone = getZoneDisplay(reading.zone);
                  const isSelected = selectedOrganId === reading.id;
                  const shortName =
                    organControls[reading.id]?.shortLabel ?? reading.label;
                  const subVessels = reading.subReadings;
                  const hasVesselMenu = Boolean(subVessels && subVessels.length > 0);

                  return (
                    <React.Fragment key={reading.id}>
                      <button
                        type="button"
                        aria-expanded={hasVesselMenu ? vesselsExpanded : undefined}
                        onClick={() => {
                          if (hasVesselMenu) {
                            setVesselsExpanded((v) => !v);
                          }
                          onSelectOrgan(isSelected ? null : reading.id);
                        }}
                        className={`w-full grid grid-cols-[minmax(0,1fr)_56px_50px_64px] items-center gap-1.5 px-2.5 py-2 text-left transition-colors cursor-pointer ${
                          isSelected
                            ? 'bg-surface-secondary ring-1 ring-inset ring-accent/45'
                            : 'hover:bg-surface-secondary/60'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="inline-flex items-center gap-1 text-xs font-medium text-foreground max-w-full">
                            <span className="truncate">{shortName}</span>
                            {hasVesselMenu && (
                              <ChevronDown
                                className={`w-3.5 h-3.5 text-muted shrink-0 transition-transform ${
                                  vesselsExpanded ? 'rotate-180' : ''
                                }`}
                              />
                            )}
                          </div>
                        </div>

                        <span className="font-mono text-xs font-semibold tabular-nums whitespace-nowrap text-foreground text-right">
                          {reading.distanceMm.toFixed(1)} mm
                        </span>
                        <span
                          className={`font-mono text-[11px] tabular-nums whitespace-nowrap text-right ${getTempTextClass(
                            reading.estimatedTempC,
                          )}`}
                        >
                          {reading.estimatedTempC.toFixed(1)}°C
                        </span>
                        <span
                          className={`text-[11px] font-medium whitespace-nowrap text-right ${zone.textClass}`}
                        >
                          {zone.glyph} {zone.label}
                        </span>
                      </button>

                      {hasVesselMenu && vesselsExpanded && (
                        <div className="bg-surface-secondary/45 divide-y divide-border/70 border-t border-border/70">
                          {subVessels!.map((v) => {
                            const vZone = getZoneDisplay(v.zone);
                            return (
                              <div
                                key={v.id}
                                className="grid grid-cols-[minmax(0,1fr)_56px_50px_64px] items-center gap-1.5 pl-3 pr-2.5 py-1.5 text-left"
                              >
                                <span
                                  className="text-[11px] text-foreground/90 truncate"
                                  title={v.label}
                                >
                                  {v.label}
                                </span>
                                <span className="font-mono text-[11px] font-medium tabular-nums whitespace-nowrap text-foreground text-right">
                                  {v.distanceMm.toFixed(1)} mm
                                </span>
                                <span
                                  className={`font-mono text-[10px] tabular-nums whitespace-nowrap text-right ${getTempTextClass(
                                    v.estimatedTempC,
                                  )}`}
                                >
                                  {v.estimatedTempC.toFixed(1)}°C
                                </span>
                                <span
                                  className={`text-[10px] font-medium whitespace-nowrap text-right ${vZone.textClass}`}
                                >
                                  {vZone.glyph} {vZone.label}
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </React.Fragment>
                  );
                })}
              </div>
            </div>
          ))
        )}

        {/* Selected Structure Detail Inspector */}
        {selectedReading && (
          <div className="p-3 rounded-[8px] border border-border bg-surface-secondary/70 space-y-2">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="text-xs font-semibold text-foreground">
                  {selectedReading.label}
                </div>
                <div className="text-[11px] text-muted mt-0.5">
                  Expected range:{' '}
                  <span className="font-mono tabular-nums text-foreground">
                    {selectedControl?.expectedRangeMm ?? '—'}
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => onSelectOrgan(null)}
                className="p-0.5 text-muted hover:text-foreground cursor-pointer"
                aria-label="Clear selected structure"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="grid grid-cols-3 gap-2 py-2 border-y border-border text-xs">
              <div>
                <div className="text-[10px] text-muted">Surface dist.</div>
                <div className="font-mono font-semibold tabular-nums text-foreground">
                  {selectedReading.distanceMm.toFixed(1)} mm
                </div>
              </div>
              <div>
                <div className="text-[10px] text-muted">Live temp</div>
                <div
                  className={`font-mono font-semibold tabular-nums ${getTempTextClass(
                    selectedReading.estimatedTempC,
                  )}`}
                >
                  {selectedReading.estimatedTempC.toFixed(1)}°C
                </div>
              </div>
              <div>
                <div className="text-[10px] text-muted">Classification</div>
                <div
                  className={`font-medium ${
                    getZoneDisplay(selectedReading.zone).textClass
                  }`}
                >
                  {getZoneDisplay(selectedReading.zone).glyph}{' '}
                  {getZoneDisplay(selectedReading.zone).label}
                </div>
              </div>
            </div>

            <p className="text-[11px] leading-relaxed text-muted">
              {selectedReading.clinicalNote}
            </p>
          </div>
        )}

        <Separator />

        {/* Secondary Collapsible Thermal Curve */}
        <Disclosure isExpanded={curveOpen} onExpandedChange={setCurveOpen}>
          <Disclosure.Heading>
            <Disclosure.Trigger className="w-full flex items-center justify-between py-1.5 text-xs font-semibold text-foreground hover:text-accent transition-colors cursor-pointer">
              <span className="inline-flex items-center gap-1.5">
                <Activity className="w-3.5 h-3.5 text-muted" />
                Thermal curve (0–360 s)
              </span>
              <ChevronDown
                className={`w-4 h-4 text-muted transition-transform ${
                  curveOpen ? 'rotate-180' : ''
                }`}
              />
            </Disclosure.Trigger>
          </Disclosure.Heading>
          <Disclosure.Content>
            <Disclosure.Body className="pt-2 pb-1">
              <CryoCurveChart
                freezeTimeSec={freezeTimeSec}
                inflationPct={inflationPct}
                selectedReading={selectedReading}
                theme={theme}
                onScrubTime={onScrubTime}
              />
            </Disclosure.Body>
          </Disclosure.Content>
        </Disclosure>
      </div>

      {/* Rail Footer: Clinical Report & JSON Telemetry Modal Trigger */}
      <div className="shrink-0 px-4 py-3 border-t border-border bg-surface">
        <Button
          size="sm"
          variant="outline"
          fullWidth
          className="h-8 text-xs font-medium rounded-[8px]"
          onPress={onOpenReportModal}
        >
          <FileJson className="w-3.5 h-3.5" />
          Clinical report &amp; JSON export
        </Button>
      </div>
    </div>
  );
};
