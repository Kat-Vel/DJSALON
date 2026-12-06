// DJ Salon account client. Accounts, sessions and face data now live on the
// server (MySQL); this file only talks to the /api routes. The browser keeps
// a cached copy of "who am I" for the page, never any passwords or face data.
(function () {
  const state = { user: null, users: [] };

  async function api(path, options) {
    const settings = options || {};
    const init = {
      method: settings.method || "GET",
      credentials: "same-origin",
      headers: {},
    };
    if (settings.body !== undefined) {
      if (settings.body instanceof FormData) {
        init.body = settings.body;
      } else {
        init.headers["Content-Type"] = "application/json";
        init.body = JSON.stringify(settings.body);
      }
    }
    let response;
    try {
      response = await fetch(path, init);
    } catch (error) {
      throw new Error(
        "Could not reach the salon server. Open the site through the server (npm start), not as a file.",
      );
    }
    let data = {};
    try {
      data = await response.json();
    } catch (error) {
      data = {};
    }
    if (!response.ok) {
      const failure = new Error(
        data.error || "Something went wrong. Please try again.",
      );
      failure.status = response.status;
      throw failure;
    }
    return data;
  }

  const isStaffy = (user) =>
    Boolean(user) && (user.role === "Owner" || user.role === "Staff");

  async function refreshUsers() {
    state.users.length = 0;
    if (isStaffy(state.user)) {
      const data = await api("/api/users");
      state.users.push(...data.users);
    }
  }

  // Resolves once the server has said who (if anyone) is signed in.
  const ready = (async function () {
    try {
      const data = await api("/api/auth/me");
      state.user = data.user;
      await refreshUsers();
    } catch (error) {
      state.user = null;
      state.users.length = 0;
    }
  })();

  async function login(identifier, password) {
    await ready;
    const result = await api("/api/auth/login", {
      method: "POST",
      body: { identifier, password },
    });
    if (result.faceRequired) {
      state.user = null;
      state.users.length = 0;
    }
    if (result.user) {
      state.user = result.user;
      await refreshUsers().catch(() => {});
    }
    return result;
  }

  function encodeFaceDescriptor(descriptor) {
    const floatDescriptor =
      descriptor instanceof Float32Array
        ? descriptor
        : new Float32Array(descriptor);
    const bytes = new Uint8Array(
      floatDescriptor.buffer,
      floatDescriptor.byteOffset,
      floatDescriptor.byteLength,
    );
    let binary = "";
    for (let index = 0; index < bytes.length; index += 8192) {
      binary += String.fromCharCode(...bytes.subarray(index, index + 8192));
    }
    return {
      descriptor: Array.from(floatDescriptor),
      descriptorBase64: btoa(binary),
    };
  }

  async function verifyFace(pendingToken, descriptor) {
    const encoded = encodeFaceDescriptor(descriptor);
    const result = await api("/api/auth/face", {
      method: "POST",
      body: { pendingToken, ...encoded },
    });
    state.user = result.user;
    return result.user;
  }

  async function logout() {
    try {
      await api("/api/auth/logout", { method: "POST", body: {} });
    } finally {
      state.user = null;
      state.users.length = 0;
    }
  }

  async function usernameAvailable(username) {
    const data = await api(
      "/api/auth/username-available?username=" + encodeURIComponent(username),
    );
    return data.available;
  }

  // Customer self-registration (needs the one-time verification token).
  async function register(account) {
    const body = new FormData();
    Object.entries(account).forEach(([key, value]) => {
      if (value instanceof Blob) {
        body.append(key, value);
      } else if (
        key === "registeredFaceDescriptor" &&
        (Array.isArray(value) || value instanceof Float32Array)
      ) {
        const encoded = encodeFaceDescriptor(value);
        body.append(key, JSON.stringify(encoded.descriptor));
        body.append("registeredFaceDescriptorBase64", encoded.descriptorBase64);
      } else if (value === undefined || value === null) {
        body.append(key, "");
      } else if (typeof value === "object") {
        body.append(key, JSON.stringify(value));
      } else {
        body.append(key, String(value));
      }
    });
    return api("/api/auth/register", { method: "POST", body });
  }

  // Owner creates a Staff or customer account.
  async function saveUser(user) {
    const data = await api("/api/users", {
      method: "POST",
      body: {
        username: user.username,
        name: user.name,
        password: user.password,
        role: user.role,
      },
    });
    return data.user;
  }

  window.DJSALON_AUTH = {
    api,
    ready,
    login,
    verifyFace,
    logout,
    register,
    saveUser,
    usernameAvailable,
    getUsers: () => state.users,
    getCurrentUser: () => state.user,
  };
})();
