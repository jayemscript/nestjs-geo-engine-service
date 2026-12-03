"use client";

import { useCallback, useEffect, useRef, useState } from 'react';
import type { AddressArea, AddressAreaDetails, AddressCountry, AddressPickerClient, AddressPickerInitialSelection, AddressPickerSelection } from '../types';

async function readAllAreas(client: AddressPickerClient, countryCode: string, parentCode?: string, signal?: AbortSignal) {
  const items: AddressArea[] = [];
  let offset = 0;
  while (true) {
    const page = await client.browseAreas(countryCode, { parentCode, offset, limit: 100 }, signal);
    items.push(...page.items);
    if (page.nextOffset === null) return items;
    offset = page.nextOffset;
  }
}

export function useAddressPicker(client: AddressPickerClient, initialSelection?: AddressPickerInitialSelection, onChange?: (selection: AddressPickerSelection | null) => void) {
  const [countries, setCountries] = useState<AddressCountry[]>([]);
  const [country, setCountry] = useState<AddressCountry | null>(null);
  const [areas, setAreas] = useState<AddressArea[][]>([]);
  const [selectedAreas, setSelectedAreas] = useState<AddressArea[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingLevel, setLoadingLevel] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [restoreMessage, setRestoreMessage] = useState<string | null>(null);
  const onChangeRef = useRef(onChange);
  const initialRef = useRef(initialSelection);
  const operation = useRef(0);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => { onChangeRef.current = onChange; }, [onChange]);

  const loadCountry = useCallback(async (selected: AddressCountry) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const current = ++operation.current;
    setCountry(selected);
    setLoading(true);
    setLoadingLevel(null);
    setError(null);
    setRestoreMessage(null);
    setAreas([]);
    setSelectedAreas([]);
    onChangeRef.current?.({ country: selected, areas: [] });
    try {
      const rootAreas = await readAllAreas(client, selected.countryCode, undefined, controller.signal);
      if (current !== operation.current) return;
      setAreas([rootAreas]);

      const saved = initialRef.current;
      if (saved?.areaCode && saved.countryCode.toUpperCase() === selected.countryCode.toUpperCase()) {
        let details: AddressAreaDetails | null = null;
        try {
          details = await client.getArea(selected.countryCode, saved.areaCode, controller.signal);
        } catch (cause) {
          if (controller.signal.aborted || current !== operation.current) return;
          if (cause instanceof Error && cause.message.includes('(404)')) {
            setRestoreMessage('The saved area could not be found. Please choose an area again.');
          } else {
            throw cause;
          }
        }
        if (details && current === operation.current) {
          const path = [...details.ancestors, details];
          const valid = path.length > 0 && path[0].parentCode === null && path.every((area, index) => index === 0 || area.parentCode === path[index - 1].code);
          if (!valid) {
            setRestoreMessage('The saved address hierarchy has changed. Please choose the areas again.');
          } else {
            const levels: AddressArea[][] = [rootAreas];
            for (const savedArea of path) {
              const levelIndex = levels.length - 1;
              if (!levels[levelIndex].some((item) => item.code === savedArea.code)) levels[levelIndex] = [...levels[levelIndex], savedArea];
              const children = await readAllAreas(client, selected.countryCode, savedArea.code, controller.signal);
              if (children.length > 0) levels.push(children);
            }
            if (current !== operation.current) return;
            setAreas(levels);
            setSelectedAreas(path);
            onChangeRef.current?.({ country: selected, areas: path });
          }
        }
      }
    } catch (cause) {
      if (!controller.signal.aborted && current === operation.current) setError(cause instanceof Error ? cause.message : 'Could not load address areas.');
    } finally {
      if (current === operation.current) setLoading(false);
    }
  }, [client]);

  useEffect(() => {
    const controller = new AbortController();
    client.listCountries(controller.signal).then((result) => {
      if (controller.signal.aborted) return;
      setCountries(result);
      const wanted = initialRef.current?.countryCode.toUpperCase();
      const selected = result.find((item) => item.countryCode.toUpperCase() === wanted) ?? (result.length === 1 ? result[0] : null);
      if (selected) void loadCountry(selected);
      else setLoading(false);
    }).catch((cause: unknown) => {
      if (!controller.signal.aborted) {
        setError(cause instanceof Error ? cause.message : 'Could not load countries.');
        setLoading(false);
      }
    });
    return () => { controller.abort(); abortRef.current?.abort(); operation.current += 1; };
  }, [client, loadCountry]);

  const selectArea = useCallback(async (level: number, area: AddressArea) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const current = ++operation.current;
    if (!country) return;
    const path = [...selectedAreas.slice(0, level), area];
    const retainedLevels = areas.slice(0, level + 1);
    setSelectedAreas(path);
    setAreas(retainedLevels);
    setError(null);
    setRestoreMessage(null);
    onChangeRef.current?.({ country, areas: path });
    setLoadingLevel(level + 1);
    try {
      const children = await readAllAreas(client, country.countryCode, area.code, controller.signal);
      if (current !== operation.current) return;
      if (children.length > 0) setAreas([...retainedLevels, children]);
    } catch (cause) {
      if (!controller.signal.aborted && current === operation.current) setError(cause instanceof Error ? cause.message : 'Could not load child areas.');
    } finally {
      if (current === operation.current) setLoadingLevel(null);
    }
  }, [areas, client, country, selectedAreas]);

  const retry = useCallback(() => {
    if (country) void loadCountry(country);
    else {
      setError(null);
      setLoading(true);
      client.listCountries().then((result) => {
        setCountries(result);
        const selected = result.length === 1 ? result[0] : null;
        if (selected) void loadCountry(selected);
        else setLoading(false);
      }).catch((cause: unknown) => { setError(cause instanceof Error ? cause.message : 'Could not load countries.'); setLoading(false); });
    }
  }, [client, country, loadCountry]);

  return { countries, country, areas, selectedAreas, loading, loadingLevel, error, restoreMessage, selectCountry: loadCountry, selectArea, retry };
}
