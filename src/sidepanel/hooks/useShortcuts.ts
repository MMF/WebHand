import { useEffect, useState } from 'react';
import { getShortcuts, onShortcutsChanged, type Shortcut } from '../../shared/shortcuts';

export function useShortcuts(): Shortcut[] {
  const [list, setList] = useState<Shortcut[]>([]);
  useEffect(() => {
    void getShortcuts().then(setList);
    return onShortcutsChanged(setList);
  }, []);
  return list;
}
