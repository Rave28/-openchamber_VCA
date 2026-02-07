import React from 'react';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';

type SwarmSettings = {
  eventMaxEvents: number;
  watchdogPollIntervalMs: number;
  watchdogStallMs: number;
  watchdogDiskWarningBytes: number;
  watchdogAutoFailStalled: boolean;
};

const formatNumber = (value: number) => (Number.isFinite(value) ? String(value) : '');

export const SwarmSettings: React.FC = () => {
  const [settings, setSettings] = React.useState<SwarmSettings | null>(null);
  const [isLoading, setIsLoading] = React.useState(false);
  const [isSaving, setIsSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const load = React.useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/swarm/settings', { headers: { Accept: 'application/json' } });
      const payload = (await res.json().catch(() => null)) as null | { settings?: SwarmSettings };
      if (!res.ok || !payload?.settings) {
        throw new Error('Failed to load swarm settings');
      }
      setSettings(payload.settings);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setIsLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void load();
  }, [load]);

  const update = <K extends keyof SwarmSettings>(key: K, value: SwarmSettings[K]) => {
    setSettings((prev) => (prev ? { ...prev, [key]: value } : prev));
  };

  const save = React.useCallback(async () => {
    if (!settings) return;
    setIsSaving(true);
    setError(null);
    try {
      const res = await fetch('/api/swarm/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(settings),
      });
      const payload = (await res.json().catch(() => null)) as null | { settings?: SwarmSettings; details?: string; error?: string };
      if (!res.ok || !payload?.settings) {
        throw new Error(payload?.details || payload?.error || 'Failed to save swarm settings');
      }
      setSettings(payload.settings);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setIsSaving(false);
    }
  }, [settings]);

  return (
    <div className="space-y-4">
      <div className="space-y-1">
        <h3 className="typography-ui-header font-semibold text-foreground">Swarm</h3>
        <p className="typography-meta text-muted-foreground">
          Configure swarm telemetry retention and watchdog thresholds.
        </p>
      </div>

      {error && (
        <div className="text-xs text-destructive">
          {error}
        </div>
      )}

      {!settings ? (
        <div className="text-sm text-muted-foreground">{isLoading ? 'Loading…' : 'No settings loaded'}</div>
      ) : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1">
            <label className="text-xs text-muted-foreground">Event retention (max events)</label>
            <Input
              value={formatNumber(settings.eventMaxEvents)}
              onChange={(e) => update('eventMaxEvents', Number(e.target.value))}
              inputMode="numeric"
            />
          </div>

          <div className="space-y-1">
            <label className="text-xs text-muted-foreground">Watchdog poll interval (ms)</label>
            <Input
              value={formatNumber(settings.watchdogPollIntervalMs)}
              onChange={(e) => update('watchdogPollIntervalMs', Number(e.target.value))}
              inputMode="numeric"
            />
          </div>

          <div className="space-y-1">
            <label className="text-xs text-muted-foreground">Stall threshold (ms)</label>
            <Input
              value={formatNumber(settings.watchdogStallMs)}
              onChange={(e) => update('watchdogStallMs', Number(e.target.value))}
              inputMode="numeric"
            />
          </div>

          <div className="space-y-1">
            <label className="text-xs text-muted-foreground">Disk warning threshold (bytes)</label>
            <Input
              value={formatNumber(settings.watchdogDiskWarningBytes)}
              onChange={(e) => update('watchdogDiskWarningBytes', Number(e.target.value))}
              inputMode="numeric"
            />
          </div>

          <div className="flex items-center gap-2">
            <input
              id="swarm-auto-fail-stalled"
              type="checkbox"
              className="h-4 w-4"
              checked={settings.watchdogAutoFailStalled}
              onChange={(e) => update('watchdogAutoFailStalled', e.target.checked)}
            />
            <label htmlFor="swarm-auto-fail-stalled" className="text-xs text-muted-foreground">
              Auto-fail agents after prolonged stalls (dangerous)
            </label>
          </div>
          {settings.watchdogAutoFailStalled && (
            <div className="text-xs text-muted-foreground sm:col-span-2">
              When enabled, the watchdog can mark stalled agents as failed automatically. Use this only if you’re comfortable with automated termination and cleanup.
            </div>
          )}
        </div>
      )}

      <div className="flex items-center gap-2">
        <Button variant="outline" size="sm" onClick={load} disabled={isLoading}>
          Refresh
        </Button>
        <Button size="sm" onClick={save} disabled={!settings || isSaving}>
          Save
        </Button>
      </div>
    </div>
  );
};
