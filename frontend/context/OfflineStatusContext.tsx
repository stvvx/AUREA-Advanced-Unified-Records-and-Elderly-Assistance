import { createContext, useContext } from 'react';

const OfflineStatusContext = createContext(false);

export const OfflineStatusProvider = OfflineStatusContext.Provider;
export function useOfflineStatus() {
  return useContext(OfflineStatusContext);
}
