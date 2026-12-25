// What the mouse and the keyboard do in each AWS view. Data only: the shell's
// ShortcutsModal lists it.
import type { ShortcutRow } from "../../shortcuts";
import type { TopologyMode } from "../../topology";

export const AWS_SHORTCUTS: Readonly<Record<TopologyMode, readonly ShortcutRow[]>> = {
  dynamic: [
    { keys: ["Click"], name: "Select", text: "Lights the object's path and shows it in Resource Detail." },
    { keys: ["Toggle"], name: "Open or close", text: "In the account view, a transit gateway or a VPC opens and closes from the toggle under it." },
    { keys: ["Wheel"], name: "Scroll", text: "Or slide two fingers on a touchpad. Hold Shift to scroll sideways." },
    { keys: ["Ctrl", "Wheel"], name: "Zoom", text: "At the pointer. Cmd on a Mac, or pinch on a touchpad." },
    { keys: ["Drag"], name: "Pan", text: "Drag the empty canvas to move the view any way." },
    { keys: ["Alt"], name: "See through", text: "Hold to see and click through Resource Detail and the Legend." },
    { keys: ["Esc"], name: "Leave the magnifier or isolate", text: "Turns the lens off, or puts the whole board back after Isolate open card." },
  ],
  static: [
    { keys: ["Wheel"], name: "Turn the accounts", text: "Over the account wheel. Over the tree the wheel scrolls, and zooms with Ctrl or Cmd." },
    { keys: ["Drag"], name: "Pan", text: "Drag the empty space of the tree." },
    { keys: ["\u2190", "\u2191", "\u2192", "\u2193"], name: "Move between cards", text: "Once the accounts or the tree have the focus." },
    { keys: ["Enter"], name: "Open or close", text: "The selected card. With Alt, everything under it too." },
    { keys: ["F"], name: "Fit", text: "Shows the whole tree." },
  ],
  ipam: [
    { keys: ["Click"], name: "Zoom in", text: "Opens a block of the address map." },
    { keys: ["Alt", "Click"], name: "Zoom out", text: "Or right-click the address map." },
  ],
};
