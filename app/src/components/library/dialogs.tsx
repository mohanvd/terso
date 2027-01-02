import * as React from 'react';
import { create } from 'zustand';
import { Dialog, DialogField } from '@/components/ui/dialog';
import type { Song } from '@/lib/library';
import { pathKey, shortFolder } from '@/lib/identity';
import { forgetFiles } from '@/store/forgetting';
import { useLibraryStore } from '@/store/libraryStore';
import { notify, reasonOf } from '@/store/noticeStore';
import { usePlaylistStore, type Playlist } from '@/store/playlistStore';
import { useViewStore } from '@/store/viewStore';
import { useWhereStore } from '@/store/whereStore';
import { EditDetails } from './EditDetails';

/**
 * The dialogs any list can ask for.
 *
 * Kept in one place and drawn once, by the window. A menu closes as its item is
 * chosen, and would take a dialog of its own with it.
 */
type Asked =
  | { kind: 'details'; songs: readonly Song[] }
  | { kind: 'new-playlist'; paths: string[] }
  | { kind: 'rename-playlist'; list: Playlist }
  | { kind: 'delete-playlist'; list: Playlist }
  | { kind: 'remove-folder'; folder: string }
  | { kind: 'forget'; paths: string[]; name: string };

const useDialogs = create<{ asked: Asked | null }>(() => ({ asked: null }));

export const showDialog = (asked: Asked): void => useDialogs.setState({ asked });
const close = () => useDialogs.setState({ asked: null });

export function Dialogs() {
  const asked = useDialogs((state) => state.asked);
  switch (asked?.kind) {
    case 'details':
      return <EditDetails songs={asked.songs} onClose={close} />;
    case 'new-playlist':
      return <NewPlaylist paths={asked.paths} />;
    case 'rename-playlist':
      return <RenamePlaylist list={asked.list} />;
    case 'delete-playlist':
      return <DeletePlaylist list={asked.list} />;
    case 'remove-folder':
      return <RemoveFolder folder={asked.folder} />;
    case 'forget':
      return <Forget paths={asked.paths} name={asked.name} />;
    default:
      return null;
  }
}

function NewPlaylist({ paths }: { paths: string[] }) {
  const [name, setName] = React.useState('');
  const create = usePlaylistStore((state) => state.create);
  return (
    <Dialog
      title="New playlist"
      confirm="Create"
      ready={name.trim() !== ''}
      onCancel={close}
      onConfirm={() => {
        close();
        void create(name, paths).then((made) => {
          if (!made) return;
          if (paths.length === 0) useViewStore.getState().visit('playlists', made.id);
          else notify(`Added to ${made.name}`);
        });
      }}
    >
      <DialogField
        aria-label="Name"
        placeholder="Name"
        value={name}
        onChange={(event) => setName(event.target.value)}
      />
    </Dialog>
  );
}

function RenamePlaylist({ list }: { list: Playlist }) {
  const [name, setName] = React.useState(list.name);
  const rename = usePlaylistStore((state) => state.rename);
  return (
    <Dialog
      title="Rename playlist"
      confirm="Rename"
      ready={name.trim() !== ''}
      onCancel={close}
      onConfirm={() => {
        close();
        void rename(list.id, name);
      }}
    >
      <DialogField
        aria-label="Name"
        value={name}
        onFocus={(event) => event.target.select()}
        onChange={(event) => setName(event.target.value)}
      />
    </Dialog>
  );
}

function RemoveFolder({ folder }: { folder: string }) {
  return (
    <Dialog
      title={`Remove ${shortFolder(folder)} from the library?`}
      description="The files stay where they are. Where you got to in them is kept too."
      confirm="Remove"
      destructive
      onCancel={close}
      onConfirm={() => {
        close();
        const { view, visit } = useViewStore.getState();
        void useLibraryStore
          .getState()
          .removeFolder(folder)
          .then(() => {
            if (view.page.id === folder) visit('home');
          })
          .catch((err: unknown) => notify(reasonOf(err)));
      }}
    />
  );
}

/** Take files out of every list there is. Said in full, because it takes their places too. */
function Forget({ paths, name }: { paths: string[]; name: string }) {
  const gone = useWhereStore((state) => paths.every((path) => state.gone.has(pathKey(path))));
  const one = paths.length === 1;
  const files = gone
    ? `${one ? 'The file is' : 'The files are'} no longer on this computer.`
    : `${one ? 'The file stays where it is' : 'The files stay where they are'}.`;
  const rest = one
    ? 'Where you got to, its bookmarks and its places in playlists are forgotten.'
    : 'Where you got to, their bookmarks and their places in playlists are forgotten.';
  return (
    <Dialog
      title={`Remove ${name} from Terso?`}
      description={`${files} ${rest}`}
      confirm="Remove"
      destructive
      onCancel={close}
      onConfirm={() => {
        close();
        void forgetFiles(paths);
      }}
    />
  );
}

function DeletePlaylist({ list }: { list: Playlist }) {
  const remove = usePlaylistStore((state) => state.remove);
  return (
    <Dialog
      title={`Delete ${list.name}?`}
      description="The list goes. The music in it stays where it is."
      confirm="Delete"
      destructive
      onCancel={close}
      onConfirm={() => {
        close();
        const { view, visit } = useViewStore.getState();
        void remove(list.id).then(() => {
          if (view.page.id === list.id) visit('playlists');
        });
      }}
    />
  );
}
