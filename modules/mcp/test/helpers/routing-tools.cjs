const assert = require('node:assert/strict');

// The minimal profile must expose project routing, but no authoring tools.
async function checkRoutingTools(client, timeout) {
  const { tools, nextCursor } = await client.listTools({}, timeout);
  assert.equal(nextCursor, undefined, 'Unexpected extra pages of routing tools');
  assert.deepEqual(tools.map(tool => tool.name).sort(), [
    'get_bridge_status', 'get_unity_command_status', 'list_unity_projects',
    'register_unity_project', 'select_unity_project', 'unregister_unity_project',
  ]);
}

module.exports = { checkRoutingTools };
