import { useDraftDestinationSlice } from "./useFolderAndDraftStore";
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
  const { sessions, folders, order } = useDraftDestinationSlice();
  const desktop = useSurfaceProfile().kind === "desktop";
  const data = { ...props, sessions, folders, order };
  return desktop ? <DraftDestinationModal {...data} /> : <DraftDestinationSheet {...data} />;
}
