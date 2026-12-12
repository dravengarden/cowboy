interface Owners {
  encoding: boolean;
  views: number;
}

const pendingUrls = new Map<string, Owners>();

export function createPendingImageUrl(blob: Blob): string {
  const url = URL.createObjectURL(blob);
  pendingUrls.set(url, { encoding: true, views: 0 });
  return url;
}

function retireIfUnused(url: string, owners: Owners): void {
  if (owners.encoding || owners.views !== 0) return;
  pendingUrls.delete(url);
  URL.revokeObjectURL(url);
}

export function retainPendingImageUrl(url: string): (() => void) | undefined {
  const owners = url.startsWith("blob:") ? pendingUrls.get(url) : undefined;
  if (!owners) return undefined;
  owners.views++;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    owners.views--;
    retireIfUnused(url, owners);
  };
}

export function finishPendingImageUrl(url: string | undefined): void {
  if (!url) return;
  const owners = pendingUrls.get(url);
  if (!owners) return;
  owners.encoding = false;
  retireIfUnused(url, owners);
}
