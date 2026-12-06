const { handler } = require("../apps/api/dist/handler.js");

module.exports = (request, response) => {
  const url = new URL(request.url, "http://localhost");
  const route = url.searchParams.get("__stockwatch_route");
  if (
    route !== null &&
    (url.pathname === "/api" || url.pathname === "/api/index")
  ) {
    url.pathname = `/api/${route}`;
  }
  url.searchParams.delete("__stockwatch_route");
  request.url = url.pathname + url.search;
  return handler(request, response);
};
