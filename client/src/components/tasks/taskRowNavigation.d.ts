export interface RowPointerPosition {
    x: number;
    y: number;
}

export interface TaskRowClickTarget {
    closest: (selector: string) => unknown;
}

export declare const shouldOpenTaskRow: (input: {
    target: TaskRowClickTarget;
    start: RowPointerPosition | null;
    end: RowPointerPosition;
    selectedText: string;
}) => boolean;
