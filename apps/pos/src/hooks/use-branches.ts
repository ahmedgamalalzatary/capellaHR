'use client';

import { useQuery } from '@tanstack/react-query';
import { useEffect } from 'react';

import { useSession } from '@/features/auth';
import { api } from '@/lib/api/client';
import { fetchAllPages } from '@/lib/api/fetch-all';

import { useAdminBranch } from './use-admin-branch';

export interface PosBranch {
  id: number;
  name: string;
}

/** The one cache entry for the branch list; every page and the top-bar picker share it. */
export const BRANCHES_QUERY_KEY = ['pos', 'branches'] as const;

/**
 * All branches, for admins (a cashier is pinned to their own branch and never lists them).
 * Pages read names from here instead of fetching `/branches` themselves.
 */
export function useBranches() {
  const isAdmin = useSession().data?.actor.type === 'admin';
  return useQuery({
    queryKey: BRANCHES_QUERY_KEY,
    queryFn: () => fetchAllPages((page) => api.getPage<PosBranch>(`/branches?page=${page}&pageSize=100`)),
    enabled: isAdmin,
    staleTime: 5 * 60_000,
  });
}

/**
 * The page-scope branch every POS page works on. For an admin it is the one picked in
 * the top bar (selected automatically when there is only one branch); a cashier's own
 * branch is resolved by the API, so for them `branchId` stays undefined and `ready` is true.
 */
export function usePageBranch() {
  const { branchId, setBranchId, isAdmin } = useAdminBranch();
  const branches = useBranches();

  useEffect(() => {
    if (!isAdmin || branches.data === undefined) return;
    const only = branches.data.length === 1 ? branches.data[0] : undefined;
    if (branchId === undefined && only) setBranchId(only.id);
    // A remembered branch that no longer exists is dropped.
    if (branchId !== undefined && !branches.data.some((branch) => branch.id === branchId)) {
      setBranchId(only?.id);
    }
  }, [isAdmin, branchId, branches.data, setBranchId]);

  const branchName = branchId === undefined ? undefined : branches.data?.find((branch) => branch.id === branchId)?.name;
  return {
    isAdmin,
    branchId: isAdmin ? branchId : undefined,
    branchName,
    setBranchId,
    branches,
    /** Whether the page has a branch to work on. */
    ready: !isAdmin || branchId !== undefined,
  };
}
