import React, { useMemo, useState } from 'react';
import {
  Button,
  Disclosure,
  Separator,
  Tabs,
} from '@heroui/react';
import {
  Activity,
  ChevronDown,
  FileJson,
  X,
} from 'lucide-react';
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
      return { glyph: '◆', label: 'In Zone', textClass: 'text-accent' };
    case 'target_missed':
      return { glyph: '▲', label: 'Off Target', textClass: 'text-warning' };
    case 'danger':
      return { glyph: '✖', label: 'Danger', textClass: 'text-danger' };
    case 'caution':
      return { glyph: '▲', label: 'Caution', textClass: 'text-warning' };
    case 'safe':
    default:
      return { glyph: '●', label: 'Safe', textClass: 'text-success' };
  }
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
        title: 'Target Nerves',
        items: filteredReadings
          .filter((r) => r.category === 'target_nerve')
          .sort(sortByDist),
      },
      {
        key: 'organs_vessels',
        title: 'Organs & Blood Vessels',
        items: filteredReadings
          .filter(
            (r) => r.category === 'risk_organ' || r.category === 'risk_vessel',
          )
          .sort(sortByDist),
      },
      {
        key: 'off_target_nerves',
        title: 'Off-Target Nerves',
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
      <div className="shrink-0 px-3.5 pt-3 pb-2.5 border-b border-border space-y-2.5">
        <div className="grid grid-cols-3 divide-x divide-border text-left">
          <div className="pr-2">
            <div className="text-[10px] uppercase tracking-wider text-muted">
              Lumen
            </div>
            <div
              className={`text-xs font-semibold mt-0.5 whitespace-nowrap ${containmentDisplay.cls}`}
            >
              {containmentDisplay.glyph} {containmentDisplay.label}
            </div>
            <div className="font-mono text-[10px] tabular-nums text-muted">
              {containment.marginMm >= 0 ? '+' : ''}
              {containment.marginMm.toFixed(1)} mm
            </div>
          </div>

          <div className="px-2">
            <div className="text-[10px] uppercase tracking-wider text-muted">
              Closest Risk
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
            <div className="text-[10px] text-muted truncate">
              {closestOffTarget
                ? organControls[closestOffTarget.id]?.shortLabel ??
                  closestOffTarget.label
                : 'No data'}
            </div>
          </div>

          <div className="pl-2">
            <div className="text-[10px] uppercase tracking-wider text-muted">
              Vagal Zone
            </div>
            <div className="font-mono text-sm font-semibold tabular-nums leading-tight mt-0.5 text-accent">
              {vagalCoverage.coveragePct}%
            </div>
            <div className="font-mono text-[10px] tabular-nums text-muted">
              {vagalCoverage.meanBandTempC.toFixed(1)}°C avg
            </div>
          </div>
        </div>

        {/* Proximity Filter Tabs */}
        <Tabs
          selectedKey={filter}
          onSelectionChange={(key) => setFilter(String(key) as DistanceFilter)}
        >
          <Tabs.ListContainer>
            <Tabs.List
              aria-label="Filter anatomical proximity list"
              className="w-full grid grid-cols-3 bg-surface-secondary p-0.5 rounded-md border border-border"
            >
              <Tabs.Tab id="all" className="text-[11px] font-medium py-1">
                All ({readings.length})
                <Tabs.Indicator />
              </Tabs.Tab>
              <Tabs.Tab
                id="within_5cm"
                className="text-[11px] font-medium py-1"
              >
                ≤ 50 mm
                <Tabs.Indicator />
              </Tabs.Tab>
              <Tabs.Tab id="at_risk" className="text-[11px] font-medium py-1">
                At Risk ({atRiskCount})
                <Tabs.Indicator />
              </Tabs.Tab>
            </Tabs.List>
          </Tabs.ListContainer>
        </Tabs>
      </div>

      {/* Primary Focal Area: Surface-to-Surface Distance Table */}
      <div className="flex-1 overflow-y-auto clinical-scroll px-3.5 py-2.5 space-y-3">
        <div className="flex items-center justify-between text-[10px] uppercase tracking-wider text-muted px-1">
          <span>Structure</span>
          <span className="flex items-center gap-5">
            <span>Clearance</span>
            <span className="w-[64px] text-right">Status</span>
          </span>
        </div>

        {groups.length === 0 ? (
          <div className="py-8 text-center text-xs text-muted border border-dashed border-border rounded-md">
            No structures match the active proximity filter.
          </div>
        ) : (
          groups.map((group) => (
            <div key={group.key} className="space-y-1">
              <div className="px-1 pt-1 text-[10px] font-semibold uppercase tracking-wider text-muted">
                {group.title}
              </div>
              <div className="divide-y divide-border/70 border border-border rounded-md overflow-hidden bg-surface">
                {group.items.map((reading) => {
                  const zone = getZoneDisplay(reading.zone);
                  const isSelected = selectedOrganId === reading.id;
                  const shortName =
                    organControls[reading.id]?.shortLabel ?? reading.label;
                  const isVessel = reading.category === 'risk_vessel';

                  return (
                    <button
                      key={reading.id}
                      type="button"
                      onClick={() =>
                        onSelectOrgan(isSelected ? null : reading.id)
                      }
                      className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 text-left transition-colors cursor-pointer ${
                        isSelected
                          ? 'bg-accent/10 ring-1 ring-inset ring-accent/45'
                          : 'hover:bg-surface-secondary/80'
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="text-xs font-medium text-foreground truncate">
                            {shortName}
                          </span>
                          {isVessel && (
                            <span className="text-[9px] uppercase tracking-wider text-muted shrink-0">
                              Vessel
                            </span>
                          )}
                        </div>
                        {freezeTimeSec > 0 && (
                          <div className="font-mono text-[10px] tabular-nums text-muted">
                            Est. {reading.estimatedTempC.toFixed(1)}°C
                          </div>
                        )}
                      </div>

                      <div className="flex items-center gap-3 shrink-0">
                        <span className="font-mono text-xs font-semibold tabular-nums text-foreground w-[54px] text-right">
                          {reading.distanceMm.toFixed(1)} mm
                        </span>
                        <span
                          className={`text-[11px] font-medium whitespace-nowrap w-[66px] text-right ${zone.textClass}`}
                        >
                          {zone.glyph} {zone.label}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          ))
        )}

        {/* Selected Structure Detail Inspector */}
        {selectedReading && (
          <div className="p-3 rounded-md border border-border bg-surface-secondary/70 space-y-2">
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

            <div className="grid grid-cols-3 gap-2 py-1.5 border-y border-border text-xs">
              <div>
                <div className="text-[10px] text-muted">Surface Dist.</div>
                <div className="font-mono font-semibold tabular-nums text-foreground">
                  {selectedReading.distanceMm.toFixed(1)} mm
                </div>
              </div>
              <div>
                <div className="text-[10px] text-muted">Est. Temp</div>
                <div className="font-mono font-medium tabular-nums text-foreground">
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

        {/* Secondary Collapsible Thermal Curve (Collapsed by Default) */}
        <Disclosure isExpanded={curveOpen} onExpandedChange={setCurveOpen}>
          <Disclosure.Heading>
            <Disclosure.Trigger className="w-full flex items-center justify-between py-1.5 text-xs font-semibold text-foreground hover:text-accent transition-colors cursor-pointer">
              <span className="inline-flex items-center gap-1.5">
                <Activity className="w-3.5 h-3.5 text-muted" />
                Thermal Curve (0–360 s)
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
      <div className="shrink-0 px-3.5 py-2.5 border-t border-border bg-surface">
        <Button
          size="sm"
          variant="outline"
          fullWidth
          className="h-8 text-xs font-medium"
          onPress={onOpenReportModal}
        >
          <FileJson className="w-3.5 h-3.5" />
          Clinical Report &amp; JSON Export
        </Button>
      </div>
    </div>
  );
};
