import { computed } from "nsh";
import { getActiveAppPlugins } from "./app";
import type { LibraryItemProps, LibrarySectionProps } from "./app-types";

export function libraryTabs(store: LibrarySectionProps["store"]) {
  if (!store.engineReady()) return [];
  return getActiveAppPlugins(store, "app.library").flatMap(({ meta, library }) =>
    library?.tab ? [{ page: library.page, meta, command: library.tab.command }] : [],
  );
}

function libraryProviders(p: Pick<LibrarySectionProps, "store"> & { page: string }) {
  return computed(() => {
    if (!p.store.engineReady()) return [];
    const { dshPid, dshVersion } = p.store.runtime();
    const scope = [p.store.deviceScope(), dshPid, dshVersion];
    return getActiveAppPlugins(p.store, "app.library").flatMap(({ meta, library }) =>
      library?.page === p.page ? [{ id: JSON.stringify([...scope, meta.id]), library }] : [],
    );
  });
}

export function LibrarySections(p: LibrarySectionProps & { page: string }) {
  const providers = libraryProviders(p);
  return (
    <If when={providers().length} else={p.actions}>
      <Each of={providers()} key={(item) => item.id}>
        {(item, index) => {
          const Section = item().library.section;
          return (
            <Section
              store={p.store}
              single={p.single}
              narrow={p.narrow}
              actions={index() === 0 ? p.actions : undefined}
              install={p.install}
            />
          );
        }}
      </Each>
    </If>
  );
}

export function LibraryItemExtras(p: LibraryItemProps & { page: string }) {
  const providers = libraryProviders(p);
  return (
    <Each of={providers().filter((item) => item.library.itemExtras)} key={(item) => item.id}>
      {(item) => {
        const Extras = item().library.itemExtras!;
        return <Extras store={p.store} itemKey={p.itemKey} />;
      }}
    </Each>
  );
}
