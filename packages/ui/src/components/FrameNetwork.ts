import { createContext, useContext } from "react";

/** Whether the frames drawn here may load from the CDNs and Google Fonts: the open project's setting. */
export const FrameNetwork = createContext(false);
export const useFrameNetwork = () => useContext(FrameNetwork);
