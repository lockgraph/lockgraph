// A git merge that stops on a conflict leaves marker lines in the file:
// `<<<<<<< ours`, `||||||| base` (diff3 style), `=======` and `>>>>>>> theirs`.
// A lock holding one is not valid in any format, and naming the cause tells the
// caller to finish the merge rather than to look for a parser defect. Each
// marker is seven characters at the start of a line, followed by a space or the
// end of the line, with either line ending.
export function hasConflictMarkers(input: string): boolean {
  return /^(?:<{7}|\|{7}|={7}|>{7})(?: |\r?$)/m.test(input)
}
