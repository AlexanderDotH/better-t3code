import { useNavigation } from "@react-navigation/native";
import type { ScopedThreadRef } from "@t3tools/contracts";

import { useCanShareWithGuest } from "./useCanShareWithGuest";

export function useThreadGuestSharing(threadRef: ScopedThreadRef | null) {
  const navigation = useNavigation();
  const allowed = useCanShareWithGuest(threadRef?.environmentId ?? null);
  const open = () => {
    if (threadRef && allowed) navigation.navigate("ThreadGuestShare", threadRef);
  };
  return { allowed, open };
}
