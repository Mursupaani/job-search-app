import { createServer } from "node:http";

const host = "127.0.0.1";
const port = 3000;

const server = createServer((request, response) => {
  const path = request.url?.split("?", 1)[0];
  if (path !== "/health") {
    response.statusCode = 404;
    response.end();
    return;
  }

  if (request.method !== "GET") {
    response.statusCode = 405;
    response.setHeader("Allow", "GET");
    response.end();
    return;
  }

  response.statusCode = 200;
  response.setHeader("Content-Type", "application/json");
  response.end(JSON.stringify({ status: "ok" }));
});

server.listen(port, host, () => {
  console.log(`Listening at http://${host}:${port}`);
});
