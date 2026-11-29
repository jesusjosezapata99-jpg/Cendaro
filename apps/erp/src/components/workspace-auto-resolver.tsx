"use client";

/**
 * WorkspaceAutoResolver — Resolves workspace on first login / cache clear,
 * evicts stale workspace IDs from previous sessions, and surfaces
 * zero-workspace state so `<WorkspaceGate>` renders onboarding instead of an
 * infinite spinner.
 */
import { createContext, useContext, useEffect } from "react";
import { useQuery } from "@tanstack/react-query";

import { isValidUuid, useWorkspace } from "~/hooks/use-workspace";
import { useTRPC } from "~/trpc/client";

interface WorkspaceResolutionState {
  hasNoWorkspaces: boolean;
  isCheckingMemberships: boolean;
}

const ResolutionCtx = createContext<WorkspaceResolutionState>({
  hasNoWorkspaces: false,
  isCheckingMemberships: false,
});

export function useWorkspaceResolution(): WorkspaceResolutionState {
  return useContext(ResolutionCtx);
}

export function WorkspaceAutoResolver({
  children,
}: {
  children: React.ReactNode;
}) {
  const { workspaceId, switchWorkspace, clearWorkspace, isReady } =
    useWorkspace();
  const trpc = useTRPC();

  const { data: workspaces, isLoading } = useQuery(
    trpc.workspace.list.queryOptions(undefined, {
      staleTime: 60_000,
      retry: 1,
    }),
  );

  useEffect(() => {
    if (!workspaces) return;

    const validWorkspaces = workspaces.filter((w) => isValidUuid(w.id));

    if (validWorkspaces.length === 0) {
      if (isReady || workspaceId) {
        clearWorkspace();
      }
      return;
    }

    // If no workspace is selected OR the stored UUID does not belong to this user, pick the first valid one
    const currentIsMember =
      Boolean(workspaceId) && validWorkspaces.some((w) => w.id === workspaceId);

    if (!currentIsMember) {
      const first = validWorkspaces[0];
      if (first) {
        switchWorkspace(first.id);
      }
    }
  }, [workspaces, workspaceId, isReady, switchWorkspace, clearWorkspace]);

  const hasNoWorkspaces =
    Array.isArray(workspaces) &&
    workspaces.filter((w) => isValidUuid(w.id)).length === 0;

  return (
    <ResolutionCtx.Provider
      value={{
        hasNoWorkspaces,
        isCheckingMemberships: isLoading && !isReady,
      }}
    >
      {children}
    </ResolutionCtx.Provider>
  );
}
