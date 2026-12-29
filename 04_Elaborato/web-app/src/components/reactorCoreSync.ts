import { useRef } from 'react';
import type { ParticleDensityPreset } from '../physics/neutronics3DModel';

export type CameraPreset = 'cutaway' | 'top' | 'inside';
export type HeroScenario = 'auto' | 'fission' | 'boron' | 'capture' | 'leakage';

export interface ReactorCoreCameraPayload {
  targetYaw: number;
  targetPitch: number;
  targetDistance: number;
  targetLookX: number;
  targetLookY: number;
  targetLookZ: number;
  autoSpin: boolean;
  camPreset: CameraPreset;
  zoomLevel: number;
  immediate?: boolean;
}

export interface ReactorCoreSettingsPayload {
  simSpeed: number;
  simPaused: boolean;
  showTrails: boolean;
  showBoron: boolean;
  showFissions: boolean;
  showProfiles: boolean;
  coreOpacityOverride: number | null;
  trackSingleNeutron: boolean;
  particleScale: number;
  particleDensity?: ParticleDensityPreset;
  heroScenario?: HeroScenario;
}

export interface ReactorCoreFullState {
  camera: ReactorCoreCameraPayload;
  settings: ReactorCoreSettingsPayload;
}

export interface ReactorCoreSyncBus {
  isLinked: () => boolean;
  setLinked: (next: boolean, sourceId?: string) => void;
  subscribeLinked: (cb: (linked: boolean) => void) => () => void;
  publishCamera: (sourceId: string, payload: ReactorCoreCameraPayload) => void;
  subscribeCamera: (id: string, cb: (payload: ReactorCoreCameraPayload) => void) => () => void;
  publishSettings: (sourceId: string, payload: ReactorCoreSettingsPayload) => void;
  subscribeSettings: (id: string, cb: (payload: ReactorCoreSettingsPayload) => void) => () => void;
  registerStateGetter: (id: string, getter: () => ReactorCoreFullState) => () => void;
}

/**
 * Bus di sincronizzazione a bassa latenza (ref-based) per accoppiare vista 3D,
 * zoom, velocità e filtri visivi tra due noccioli affiancati (Uranio e Torio)
 * senza causare re-render React ad ogni frame durante il trascinamento.
 */
export function createReactorCoreSyncBus(initialLinked = true): ReactorCoreSyncBus {
  let linked = initialLinked;
  const linkedListeners = new Set<(next: boolean) => void>();
  const cameraListeners = new Map<string, (payload: ReactorCoreCameraPayload) => void>();
  const settingsListeners = new Map<string, (payload: ReactorCoreSettingsPayload) => void>();
  const stateGetters = new Map<string, () => ReactorCoreFullState>();

  return {
    isLinked: () => linked,
    setLinked: (next, sourceId) => {
      if (linked === next) return;
      linked = next;
      linkedListeners.forEach((cb) => cb(linked));
      if (linked) {
        const effectiveSourceId = sourceId ?? stateGetters.keys().next().value;
        const snapshot = effectiveSourceId ? stateGetters.get(effectiveSourceId)?.() : undefined;
        if (snapshot && effectiveSourceId) {
          cameraListeners.forEach((cb, id) => {
            if (id !== effectiveSourceId) cb({ ...snapshot.camera, immediate: false });
          });
          settingsListeners.forEach((cb, id) => {
            if (id !== effectiveSourceId) cb(snapshot.settings);
          });
        }
      }
    },
    subscribeLinked: (cb) => {
      linkedListeners.add(cb);
      return () => {
        linkedListeners.delete(cb);
      };
    },
    publishCamera: (sourceId, payload) => {
      if (!linked) return;
      cameraListeners.forEach((cb, id) => {
        if (id !== sourceId) cb(payload);
      });
    },
    subscribeCamera: (id, cb) => {
      cameraListeners.set(id, cb);
      return () => {
        cameraListeners.delete(id);
      };
    },
    publishSettings: (sourceId, payload) => {
      if (!linked) return;
      settingsListeners.forEach((cb, id) => {
        if (id !== sourceId) cb(payload);
      });
    },
    subscribeSettings: (id, cb) => {
      settingsListeners.set(id, cb);
      return () => {
        settingsListeners.delete(id);
      };
    },
    registerStateGetter: (id, getter) => {
      stateGetters.set(id, getter);
      return () => {
        stateGetters.delete(id);
      };
    },
  };
}

/** Hook che mantiene un'istanza stabile di ReactorCoreSyncBus per l'intero ciclo di vita del componente padre. */
export function useReactorCoreSync(initialLinked = true): ReactorCoreSyncBus {
  const busRef = useRef<ReactorCoreSyncBus | null>(null);
  if (!busRef.current) {
    busRef.current = createReactorCoreSyncBus(initialLinked);
  }
  return busRef.current;
}
