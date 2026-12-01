export function getFirstErrorMessage(messages) {
  const candidates = Array.isArray(messages) ? messages : [messages];

  return (
    candidates.find(
      (message) => typeof message === "string" && message.trim().length > 0
    ) ?? ""
  );
}
