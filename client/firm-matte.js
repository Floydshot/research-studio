const vertexSource = `
  attribute vec2 point;
  varying vec2 uv;

  void main() {
    uv = point * 0.5 + 0.5;
    gl_Position = vec4(point, 0.0, 1.0);
  }
`;

const fragmentSource = `
  precision mediump float;
  uniform sampler2D frame;
  uniform vec2 crop;
  uniform float focusX;
  uniform float ending;
  varying vec2 uv;

  void main() {
    vec3 pixel = texture2D(frame, uv * crop + (1.0 - crop) * vec2(focusX, 0.5)).rgb;
    vec2 sides = abs(uv * 2.0 - 1.0);
    float edge = smoothstep(0.57, 1.14, length(sides * vec2(0.94, 0.83)));
    float boundary = 1.0 - smoothstep(0.80, 1.0, max(sides.x, sides.y));
    float light = dot(pixel, vec3(0.2126, 0.7152, 0.0722));
    // Let the light, warm paper recede faster than the saturated leaves and water.
    float paper = smoothstep(0.40, 0.72, light)
      * smoothstep(0.01, 0.135, pixel.r - pixel.b)
      * smoothstep(-0.02, 0.07, pixel.r - pixel.g);
    float alpha = boundary * (1.0 - 0.53 * edge) * (1.0 - paper * (0.07 + 0.59 * edge));
    vec3 paperTone = mix(vec3(0.70, 0.66, 0.59), vec3(0.93, 0.88, 0.79), (uv.x + uv.y) * 0.5);
    vec3 colour = mix(pixel, paperTone, 0.33 * edge * paper);
    colour *= 1.0 - 0.16 * smoothstep(0.0, 1.0, ending) * smoothstep(0.44, 0.80, light);
    gl_FragColor = vec4(colour, alpha);
  }
`;

export function createFilmMatte(canvas, film) {
  const gl = canvas.getContext('webgl', {
    alpha: true, antialias: false, premultipliedAlpha: false,
    preserveDrawingBuffer: true, powerPreference: 'low-power'
  });
  if (!gl) return null;

  const program = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, vertexSource], [gl.FRAGMENT_SHADER, fragmentSource]]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) return null;
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
  gl.useProgram(program);

  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const point = gl.getAttribLocation(program, 'point');
  gl.enableVertexAttribArray(point);
  gl.vertexAttribPointer(point, 2, gl.FLOAT, false, 0, 0);

  const crop = gl.getUniformLocation(program, 'crop');
  const focusX = gl.getUniformLocation(program, 'focusX');
  const ending = gl.getUniformLocation(program, 'ending');
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);

  return (finalProgress, horizontalFocus = .5) => {
    if (gl.isContextLost() || !film.videoWidth || !canvas.clientWidth) return false;
    const scale = Math.min(1, film.videoWidth / canvas.clientWidth);
    const width = Math.max(1, Math.round(canvas.clientWidth * scale));
    const height = Math.max(1, Math.round(canvas.clientHeight * scale));
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
      gl.viewport(0, 0, width, height);
    }
    const relativeRatio = (width / height) / (film.videoWidth / film.videoHeight);
    gl.uniform2f(crop, Math.min(1, relativeRatio), Math.min(1, 1 / relativeRatio));
    gl.uniform1f(focusX, horizontalFocus);
    gl.uniform1f(ending, finalProgress);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, film);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    return true;
  };
}
