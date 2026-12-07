export const shouldOpenTaskRow = ({ target, start, end, selectedText }) => {
    if (target.closest("a,button,input,select,textarea,[role='button'],[role='menuitem']")) return false;
    if (selectedText) return false;
    if (start && (Math.abs(end.x - start.x) > 5 || Math.abs(end.y - start.y) > 5)) return false;
    return true;
};
