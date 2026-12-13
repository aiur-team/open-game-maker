export function makeDraw(canvas: HTMLCanvasElement, webgl: boolean): () => void {
  if (!webgl) {
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Synthetic fixture needs a 2D canvas');
    return () => {
      context.fillStyle = '#36d8aa';
      context.fillRect(0, 0, canvas.width / 2, canvas.height);
    };
  }

  const gl = canvas.getContext('webgl');
  if (!gl) throw new Error('Synthetic mGBA fixture needs WebGL');
  const program = gl.createProgram();
  const vertex = gl.createShader(gl.VERTEX_SHADER);
  const fragment = gl.createShader(gl.FRAGMENT_SHADER);
  if (!program || !vertex || !fragment) throw new Error('Could not allocate synthetic mGBA draw');
  gl.shaderSource(vertex, 'attribute vec2 point; void main() { gl_Position = vec4(point, 0., 1.); }');
  gl.shaderSource(fragment, 'void main() { gl_FragColor = vec4(.2, .8, .5, 1.); }');
  gl.compileShader(vertex);
  gl.compileShader(fragment);
  gl.attachShader(program, vertex);
  gl.attachShader(program, fragment);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error('Could not link synthetic mGBA draw');
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 0, -1, -1, 1, 0, 1]), gl.STATIC_DRAW);
  const point = gl.getAttribLocation(program, 'point');
  gl.enableVertexAttribArray(point);
  gl.vertexAttribPointer(point, 2, gl.FLOAT, false, 0, 0);
  return () => {
    // The pinned observer intentionally samples every eighth WebGL draw.
    for (let draw = 0; draw < 8; draw++) gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  };
}
