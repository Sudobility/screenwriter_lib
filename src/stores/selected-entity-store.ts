import { createStore, type StoreApi } from "zustand/vanilla";

/**
 * Persistence port for "which entity (workspace) is selected" — the one app project CRUD runs against.
 * The platform owns the actual storage: `localStorage` on web, `AsyncStorage`/MMKV/etc. on native, and
 * any key naming or legacy-key migration. The lib only reads and writes through this port, so no UI or
 * lib code ever touches a storage API directly.
 */
export interface SelectedEntityPort {
  /** The persisted selected entity id, or null when none is set (or entities are disabled). */
  get(): string | null;
  /** Persist the selected entity id, or clear it with null. */
  set(id: string | null): void;
}

export interface SelectedEntityState {
  /** The selected entity id, or null when none is set. */
  entityId: string | null;
  /** Persist and update the selected entity id (null clears it). */
  setEntityId(id: string | null): void;
}

export type SelectedEntityStore = StoreApi<SelectedEntityState>;

/** A store over the selected-entity port: its initial value is read from the port; writes persist through it. */
export function createSelectedEntityStore(port: SelectedEntityPort): SelectedEntityStore {
  return createStore<SelectedEntityState>((set) => ({
    entityId: port.get(),
    setEntityId: (id) => {
      port.set(id);
      set({ entityId: id });
    },
  }));
}
