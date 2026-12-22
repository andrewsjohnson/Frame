export function inStage(status, choice) {
  return choice === 5 ? status !== 4 : choice === 0 ? true : status === choice
}
