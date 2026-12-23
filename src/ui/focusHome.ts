import { createContext, useContext } from 'react';

/**
 * The reader's text, for everything of the kit that opens inside the reader: closed with a pointer, it
 * hands the keyboard to the text, so that the reading keys work at once (closeFocus). No provider
 * (the library, Settings): the focus goes back to what opened it.
 */
export const FocusHomeContext = createContext<(() => HTMLElement | null) | undefined>(undefined);
export const useFocusHome = () => useContext(FocusHomeContext);
