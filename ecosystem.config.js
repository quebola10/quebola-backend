module.exports = {
  "apps": [
    {
      "name": "chat-server",
      "script": "dist/main.js",
      "instances": 1,
      "exec_mode": "fork",
      "env": {
        "NODE_ENV": "production",
        "PORT": 4000
      },
      "error_file": "/var/log/chat-server/error.log",
      "out_file": "/var/log/chat-server/out.log",
      "watch": false
    }
  ]
};