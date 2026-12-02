import { useStoreSelector } from "./store";
import { useSurfaceProfile } from "./surface/SurfaceProfile";

import {
  DraftDestinationModal,
  DraftDestinationSheet,
  type DraftDestinationProps,
} from "./DraftDestinationViews";
export {
  DraftDestinationModal,
  DraftDestinationSheet,
  type DraftDestinationData,
} from "./DraftDestinationViews";

export function DraftDestinationPicker(props: DraftDestinationProps): React.JSX.Element {
  const sessions = useStoreSelector((snapshot) => snapshot.sessions);
  const folders = useStoreSelector((snapshot) => snapshot.sessionFolders);
  const order = useStoreSelector((snapshot) => snapshot.workspaceOrder);
  const desktop = useSurfaceProfile().kind === "desktop";
  const data = { ...props, sessions, folders, order };
  return desktop ? <DraftDestinationModal {...data} /> : <DraftDestinationSheet {...data} />;
}
