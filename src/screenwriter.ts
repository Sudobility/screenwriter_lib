import { cryptoIdSource, newId, type Actor } from "@sudobility/writing_core";
import {
  ScreenwriterClient,
  SyncClient,
  type NetworkClient,
  type SyncClientOptions,
} from "@sudobility/screenwriter_client";
import type { AuthPort } from "./ports/auth";
import type { OfflineDocStore } from "./ports/offline";
import { createAuthStore, type AuthStore } from "./stores/auth-store";
import {
  createDocumentsStore,
  type DocumentsStore,
} from "./stores/documents-store";
import {
  createProjectsStore,
  type ProjectsStore,
} from "./stores/projects-store";
import {
  createTemplatesStore,
  type TemplatesStore,
} from "./stores/templates-store";
import {
  createSelectedEntityStore,
  type SelectedEntityPort,
  type SelectedEntityStore,
} from "./stores/selected-entity-store";
import {
  colorForUid,
  openDocumentSession,
  type OpenSessionOptions,
} from "./session/document-session";
import {
  createImportExportFlow,
  type ImportExportFlow,
} from "./flows/import-export";
import { createAiFlow, type AiFlow, type AiFlowOptions } from "./flows/ai";
import { createApiKeysFlow, type ApiKeysFlow } from "./flows/api-keys";
import { createCharacterImagesFlow, type CharacterImagesFlow } from "./character-images";
import { createLocationImagesFlow, type LocationImagesFlow } from "./location-images";
import { createPropImagesFlow, type PropImagesFlow } from "./prop-images";
import { createProductionImagesFlow, type ProductionImagesFlow } from "./production-images";
import type { ProductionImageKind } from "@sudobility/screenwriter_types";
import type { DocumentSession } from "./session/types";

export interface ScreenwriterConfig {
  /** The only door to the network (REST). */
  network: NetworkClient;
  /** API origin, e.g. `http://localhost:8036`. */
  baseUrl: string;
  auth: AuthPort;
  offline: OfflineDocStore;
  /** Extra `SyncClient` options (`WebSocketImpl`, `deviceId`, `awarenessTimeoutMs`, ...). `url`/`getToken` are wired here. */
  sync?: Partial<Omit<SyncClientOptions, "url" | "getToken">>;
  /** Defaults for `openDocumentSession`. */
  session?: OpenSessionOptions;
  /**
   * Current selected entity id for app project CRUD; omitted by integrations that remain personal-only.
   * @deprecated Prefer `selectedEntity` (a read/write port), which also lets the UI change the selection
   * without touching a storage API. If both are given, `selectedEntity` wins.
   */
  getSelectedEntityId?: () => string | null;
  /**
   * Persistence port for the selected entity (workspace) id — read and written through `stores.selectedEntity`
   * and `useSelectedEntity()`. Omitted by integrations that remain personal-only.
   */
  selectedEntity?: SelectedEntityPort;
}

export interface Screenwriter {
  readonly client: ScreenwriterClient;
  readonly sync: SyncClient;
  readonly auth: AuthPort;
  readonly offline: OfflineDocStore;
  /** Import a script into a project, export a document (bytes in, bytes out). */
  readonly importExport: ImportExportFlow;
  /** A review-and-polish flow for one document. The caller owns it: `dispose()` when done. */
  createAi(documentId: string, options?: AiFlowOptions): AiFlow;
  createCharacterImages(documentId: string, characterId: string): CharacterImagesFlow;
  createLocationImages(documentId: string, locationId: string): LocationImagesFlow;
  createPropImages(documentId: string, propId: string): PropImagesFlow;
  createProductionImages(documentId: string, kind: ProductionImageKind, subjectId: string): ProductionImagesFlow;
  /** Personal API keys for the signed-in user's personal entity. The caller owns it: `dispose()` when done. */
  createApiKeys(): ApiKeysFlow;
  readonly stores: {
    auth: AuthStore;
    projects: ProjectsStore;
    documents: DocumentsStore;
    templates: TemplatesStore;
    selectedEntity: SelectedEntityStore;
  };
  /**
   * Open a document. One live session per document: concurrent opens share it (reference counted), and the
   * session really closes when every holder has called `close()`. Call `close()` once per open.
   */
  openDocumentSession(
    documentId: string,
    options?: OpenSessionOptions,
  ): Promise<DocumentSession>;
  /** Stop sync and detach listeners. */
  dispose(): void;
}

/** Wires the injected ports into the client, sync client, stores and session factory. */
export function createScreenwriter(config: ScreenwriterConfig): Screenwriter {
  const { network, baseUrl, auth, offline } = config;
  // One source of truth for the selected entity: a store over the injected port (or the legacy read-only
  // `getSelectedEntityId`, wrapped). The client and project store both read it, so a UI write propagates.
  const entityPort: SelectedEntityPort =
    config.selectedEntity ?? {
      get: () => config.getSelectedEntityId?.() ?? null,
      set: () => {},
    };
  const selectedEntity = createSelectedEntityStore(entityPort);
  const client = new ScreenwriterClient({
    network,
    baseUrl,
    getToken: (f) => auth.getToken(f),
    getSelectedEntityId: () => selectedEntity.getState().entityId,
  });
  const sync = new SyncClient({
    ...config.sync,
    url: client.syncUrl(),
    getToken: (f) => auth.getToken(f),
  });

  const authStore = createAuthStore(auth, client);
  const getPersonalEntityId = async () => {
    const me = authStore.store.getState().me ?? (await client.me());
    return me.personalEntityId;
  };
  const getProjectEntityId = async () =>
    selectedEntity.getState().entityId ?? (await getPersonalEntityId());
  const projects = createProjectsStore(client, getProjectEntityId);
  const documents = createDocumentsStore(client);
  const templates = createTemplatesStore(client);

  // A different user (or none) means everything cached belongs to someone else.
  let lastUid = auth.currentUser?.uid ?? null;
  const offAuth = auth.onChange((user) => {
    const uid = user?.uid ?? null;
    if (uid === lastUid) return;
    lastUid = uid;
    projects.getState().reset();
    documents.getState().reset();
    templates.getState().reset();
    if (!user) sync.disconnect();
  });

  const getActor = (): Actor => {
    const u = auth.currentUser;
    if (!u) throw new Error("Sign in before opening a document");
    return {
      userId: u.uid,
      displayName: u.displayName ?? u.email ?? u.uid,
      color: colorForUid(u.uid),
      kind: "human",
    };
  };

  const open = new Map<
    string,
    { promise: Promise<DocumentSession>; refs: number }
  >();
  const closing = new Map<string, Promise<void>>();

  const importExport = createImportExportFlow(client, {
    newDocumentId: () => newId("doc", cryptoIdSource),
    onImported: (pid, doc) => documents.getState().upsert(pid, doc),
    // exporting reads the server's copy: let this device's open session push its edits first
    beforeExport: async (id) => {
      const entry = open.get(id);
      if (entry) await (await entry.promise).settle();
    },
  });

  return {
    client,
    sync,
    importExport,
    createCharacterImages: (documentId, characterId) => createCharacterImagesFlow(client, documentId, characterId),
    createLocationImages: (documentId, locationId) => createLocationImagesFlow(client, documentId, locationId),
    createPropImages: (documentId, propId) => createPropImagesFlow(client, documentId, propId),
    createProductionImages: (documentId, kind, subjectId) => createProductionImagesFlow(client, documentId, kind, subjectId),
    auth,
    offline,
    createAi: (documentId, options) =>
      createAiFlow(client, documentId, options),
    createApiKeys: () => createApiKeysFlow(client, getPersonalEntityId),
    stores: { auth: authStore.store, projects, documents, templates, selectedEntity },

    openDocumentSession(documentId, options) {
      let entry = open.get(documentId);
      if (!entry) {
        // A previous session of this document may still be closing: let it finish first.
        const promise = (closing.get(documentId) ?? Promise.resolve()).then(
          () =>
            openDocumentSession(
              { client, sync, offline, getActor },
              documentId,
              { ...config.session, ...options },
            ),
        );
        entry = { promise, refs: 0 };
        open.set(documentId, entry);
        promise.catch(() => {
          if (open.get(documentId) === entry) open.delete(documentId);
        });
      }
      const e = entry;
      e.refs++;
      return e.promise.then((session) => {
        let released = false;
        // Same session for every holder; only `close` differs (release one reference).
        return Object.create(session, {
          close: {
            value: async () => {
              if (released) return;
              released = true;
              if (--e.refs > 0) return;
              if (open.get(documentId) === e) open.delete(documentId);
              const c = session.close();
              closing.set(documentId, c);
              await c;
              if (closing.get(documentId) === c) closing.delete(documentId);
            },
          },
        }) as DocumentSession;
      });
    },

    dispose() {
      offAuth();
      authStore.dispose();
      sync.disconnect();
    },
  };
}
