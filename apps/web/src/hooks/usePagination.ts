import { useCallback, useEffect } from "react";
import { useSearchParams } from "react-router";

const VALID_LIMITS = new Set([25, 50, 100]);

export function useUrlPagination(
  options: {
    offsetKey?: string;
    limitKey?: string;
    defaultLimit?: number;
    total?: number;
    actualLimit?: number;
    isPlaceholderData?: boolean;
    enabled?: boolean;
  } = {},
) {
  const {
    offsetKey = "offset",
    limitKey = "limit",
    defaultLimit = 25,
    total,
    actualLimit,
    isPlaceholderData = false,
    enabled = true,
  } = options;
  const [searchParams, setSearchParams] = useSearchParams();

  const rawLimit = Number(searchParams.get(limitKey) ?? defaultLimit);
  const limit = VALID_LIMITS.has(rawLimit) ? rawLimit : defaultLimit;
  const rawOffset = Number(searchParams.get(offsetKey) ?? 0);
  const offset = Number.isSafeInteger(rawOffset) && rawOffset >= 0 ? rawOffset : 0;

  const updateParams = useCallback(
    (updates: Record<string, string | null>) => {
      setSearchParams(
        (current) => {
          const next = new URLSearchParams(current);
          for (const [key, value] of Object.entries(updates)) {
            if (value === null || value === "") next.delete(key);
            else next.set(key, value);
          }
          return next;
        },
        { replace: true },
      );
    },
    [setSearchParams],
  );

  const effectiveLimit = actualLimit ?? limit;

  useEffect(() => {
    if (!enabled || total === undefined || isPlaceholderData || offset === 0 || offset < total) return;
    const lastOffset = total === 0 ? 0 : Math.floor((total - 1) / effectiveLimit) * effectiveLimit;
    updateParams({ [offsetKey]: lastOffset > 0 ? String(lastOffset) : null });
  }, [effectiveLimit, enabled, isPlaceholderData, offset, offsetKey, total, updateParams]);

  const setOffset = useCallback(
    (nextOffset: number) => {
      updateParams({ [offsetKey]: nextOffset > 0 ? String(nextOffset) : null });
    },
    [offsetKey, updateParams],
  );

  return { searchParams, limit, offset, updateParams, setOffset };
}
