import { useState, useEffect, useRef, useMemo, useCallback } from "react";
import { api } from "../api/client";
import {
  workspaceNameFromMetadata,
  workspaceNameFromUri,
} from "../utils/workspaceNames";

const CUSTOM_WORKSPACES_KEY = "porta-custom-workspaces";

function normalizeWorkspaceInput(raw: string): string | null {
  const trimmed = raw.trim().replace(/^["']|["']$/g, "").trim();
  if (!trimmed) return null;
  if (/^file:\/\//i.test(trimmed)) {
    return trimmed.replace(/[/\\]+$/, "");
  }
  const normalized = trimmed.replace(/\\/g, "/").replace(/\/+$/, "");
  if (/^[a-zA-Z]:/.test(normalized)) {
    return `file:///${normalized}`;
  }
  if (normalized.startsWith("/")) {
    return `file://${normalized}`;
  }
  return null;
}

function readCustomWorkspaces(): { uri: string; name: string }[] {
  try {
    const raw = localStorage.getItem(CUSTOM_WORKSPACES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is { uri: string; name: string } =>
        Boolean(item && typeof item.uri === "string" && typeof item.name === "string"),
    );
  } catch {
    return [];
  }
}

/** Extract a short slug from a workspace URI: file:///home/user/work/porta → porta */
function slugFromUri(uri: string): string {
  return workspaceNameFromUri(uri);
}

/** Resolve a slug back to a full workspace URI using the workspace list. */
function uriFromSlug(
  slug: string,
  workspaces: { uri: string; name: string }[],
): string | undefined {
  return workspaces.find((w) => slugFromUri(w.uri) === slug)?.uri;
}

interface ConversationEntry {
  id: string;
  summary: {
    lastModifiedTime?: string;
    workspaces?: {
      workspaceFolderAbsoluteUri?: string;
      repository?: { computedName?: string };
    }[];
  };
}

interface UseWorkspacesResult {
  workspaces: { uri: string; name: string }[];
  currentWorkspaceUri: string | undefined;
  addCustomWorkspace: (rawPath: string) => { uri: string; name: string } | null;
}

/**
 * Merge workspace sources: LS API + conversation metadata.
 * Returns a stable list of known workspaces and the resolved URI for the current URL slug.
 */
export function useWorkspaces(
  conversations: ConversationEntry[],
  projectSlug: string | undefined,
): UseWorkspacesResult {
  const [apiWorkspaces, setApiWorkspaces] = useState<
    { uri: string; name: string }[]
  >([]);
  const [customWorkspaces, setCustomWorkspaces] = useState<
    { uri: string; name: string }[]
  >(() => readCustomWorkspaces());
  const wsInitialized = useRef(false);

  const addCustomWorkspace = useCallback((rawPath: string) => {
    const uri = normalizeWorkspaceInput(rawPath);
    if (!uri) return null;
    const entry = { uri, name: workspaceNameFromUri(uri) };
    setCustomWorkspaces((prev) => {
      const next = [entry, ...prev.filter((w) => w.uri !== uri)];
      try {
        localStorage.setItem(CUSTOM_WORKSPACES_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage errors
      }
      return next;
    });
    return entry;
  }, []);

  useEffect(() => {
    // Collect from conversations and track their last modified time
    const fromConvs = new Map<string, string>();
    const workspaceRecency = new Map<string, number>();

    for (const conv of conversations) {
      const ws = conv.summary.workspaces?.[0];
      if (!ws?.workspaceFolderAbsoluteUri) continue;
      const uri = ws.workspaceFolderAbsoluteUri;
      const name = workspaceNameFromMetadata(ws);
      fromConvs.set(uri, name);

      const time = conv.summary.lastModifiedTime
        ? new Date(conv.summary.lastModifiedTime).getTime()
        : 0;
      const existing = workspaceRecency.get(uri) ?? 0;
      if (time > existing) {
        workspaceRecency.set(uri, time);
      }
    }

    // Collect from LS API
    api
      .getWorkspaces()
      .then((data) => {
        const fromApi = (data.workspaceInfos ?? []).map((w) => ({
          uri: w.workspaceUri,
          name: workspaceNameFromUri(w.workspaceUri),
        }));

        // Assign a high score (current time) to active workspaces that don't have past conversations
        // so that they stay at the very top of the list.
        for (const w of fromApi) {
          if (!workspaceRecency.has(w.uri)) {
            workspaceRecency.set(w.uri, Date.now());
          }
        }

        const merged = new Map<string, string>();
        for (const w of fromApi) merged.set(w.uri, w.name);
        for (const [uri, name] of fromConvs) {
          if (!merged.has(uri)) merged.set(uri, name);
        }

        const list = Array.from(merged, ([uri, name]) => ({ uri, name }));
        list.sort((a, b) => {
          const timeA = workspaceRecency.get(a.uri) ?? 0;
          const timeB = workspaceRecency.get(b.uri) ?? 0;
          return timeB - timeA;
        });

        setApiWorkspaces(list);
        wsInitialized.current = true;
      })
      .catch(() => {
        const list = Array.from(fromConvs, ([uri, name]) => ({ uri, name }));
        list.sort((a, b) => {
          const timeA = workspaceRecency.get(a.uri) ?? 0;
          const timeB = workspaceRecency.get(b.uri) ?? 0;
          return timeB - timeA;
        });
        setApiWorkspaces(list);
        wsInitialized.current = true;
      });
  }, [conversations]);

  const workspaces = useMemo(() => {
    const merged = new Map<string, { uri: string; name: string }>();
    for (const w of apiWorkspaces) merged.set(w.uri, w);
    for (const w of customWorkspaces) {
      if (!merged.has(w.uri)) merged.set(w.uri, w);
    }
    return Array.from(merged.values());
  }, [apiWorkspaces, customWorkspaces]);

  const currentWorkspaceUri = useMemo(
    () =>
      projectSlug && projectSlug !== "unknown"
        ? uriFromSlug(projectSlug, workspaces)
        : undefined,
    [projectSlug, workspaces],
  );

  return { workspaces, currentWorkspaceUri, addCustomWorkspace };
}

export { slugFromUri, uriFromSlug };
