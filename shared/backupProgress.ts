export type BackupProgress = {
  stage: string;
  done: number;
  total: number;
  unit?: "bytes" | "files" | "records";
};
