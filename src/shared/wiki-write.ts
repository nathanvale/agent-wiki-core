export type WikiWriteSeam = {
  readonly fsyncFile?: (fd: number, path: string) => void;
  readonly rename?: (fromPath: string, toPath: string) => void;
  readonly fsyncFolder?: (folderPath: string) => void;
};
