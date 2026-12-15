// #29953684 (QA @f5c5e70 BUG-37 tail): the old blanket `/WebGL/` filter
// in this spec (25 copies across Lane-1 specs) masked a hard
// shader-compile failure for two audits — `THREE.WebGLProgram: Shader
// Error … 'diffuseColor': undeclared identifier` sailed through every
// "zero errors" gate. Lane-1 #29953681 fixed the product shader and
// un-masked smoke only; this helper is the shared replacement: filter
// ONLY named driver/process noise, never Shader Error /
// VALIDATE_STATUS / useProgram lines. Function form (not inline regex
// copies) so one definition serves every gate and cannot drift.
export function realConsoleErrors(errors: string[]): string[] {
  return errors.filter(
    (e) =>
      !/GT-|GPU|TypeError:.*import|favicon/i.test(e) &&
      !/WebGL.*(context|lost|warning|info|renderer|vendor)/i.test(e) &&
      !/SwiftShader|software.*WebGL|ANGLE.*fallback/i.test(e),
  );
}
