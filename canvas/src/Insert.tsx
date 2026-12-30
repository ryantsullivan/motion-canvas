// The Insert menu: what can go into the clip, by what it looks like.
import {
  BarInsert,
  CommandDropdown,
  MenuPictures,
  type Command,
  type MenuEntry,
} from '@canvas/design';

export function Insert({
  things,
  charts,
  others,
  disabled,
}: {
  things: Command[];
  charts: Command[];
  others: MenuEntry[][];
  disabled: boolean;
}) {
  return (
    <CommandDropdown
      align="start"
      label="Insert"
      disabled={disabled}
      before={(choose) => (
        <>
          <MenuPictures label="Text and shapes" commands={things} choose={choose} named />
          <MenuPictures label="Charts" commands={charts} choose={choose} named />
        </>
      )}
      groups={others}
      trigger={<BarInsert disabled={disabled} />}
    />
  );
}
