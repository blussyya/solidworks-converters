'use strict';
// Independent of reference exports. Work on the triangle's float32 STL coordinates
// in metres. Virtual subdivision checks the flat facet without modifying the mesh.
const G=require('../geom/eval');
const midpoint = (a,b) => a.map((v,k) => (v+b[k])/2);
const stlPoint = p => p.map(x => Math.fround(x*1000)/1000);

function checkFacet(s, points, tolerance) {
  function sample(p) {
    const q = G.sub(p,s.c), h = G.dot(q,s.a);
    const rho = G.norm(G.sub(q,G.mul(s.a,h)));
    const d = Math.hypot(rho-s.R,h);
    return {p,rho,d,error:Math.abs(d-s.r)};
  }
  function visit(a,b,c,depth) {
    for (const point of [a,b,c]) if (point.error > tolerance) return point;
    const diameter = Math.max(G.dist(a.p,b.p),G.dist(b.p,c.p),G.dist(c.p,a.p));
    const denom = Math.min(Math.max(a.rho,b.rho,c.rho),Math.max(a.d,b.d,c.d))-diameter;
    if (denom > 0 && Math.max(a.error,b.error,c.error)+diameter**2/(6*denom) <= tolerance) return null;
    if (depth === 10) throw Error('undecided torus distance bound');
    const ab = sample(midpoint(a.p,b.p)), bc = sample(midpoint(b.p,c.p)), ca = sample(midpoint(c.p,a.p));
    return visit(ab,bc,ca,depth+1) || visit(a,ab,ca,depth+1) ||
           visit(ab,b,bc,depth+1) || visit(ca,bc,c,depth+1);
  }
  return visit(...points.map(sample),0);
}

function insertion(s, points, tolerance, witness) {
  const [a,b,c] = points, u=G.sub(b,a), v=G.sub(c,a);
  let largest = -1, best = null;
  for (let i=0; i<=16; ++i) for (let j=0; j<=16-i; ++j) {
    const p = G.add(a,G.add(G.mul(u,i/16),G.mul(v,j/16)));
    const d = Math.abs(G.surfaceDistance(s,p).d);
    if (d>largest) {largest=d;best={p,i,j};}
  }
  if (largest <= tolerance) best = witness;
  else if (best.i===0 || best.j===0 || best.i+best.j===16)
    throw Error('peak is on a shared edge; conforming edge repair required');
  const uv = G.surfaceInverse(s,best.p);
  const foot = G.surfaceEval(s,uv.u,uv.v).p;
  const normal=G.cross(u,v);
  for(let i=0;i<3;i++) {
    const start=points[i],end=points[(i+1)%3];
    if(G.dot(normal,G.cross(G.sub(end,start),G.sub(stlPoint(foot),start)))<=0)
      throw Error('projected point would invert a facet');
  }
  return foot;
}

function repair(mesh, model, tolerance) {
  const surfaces = new Map(model.faces.map(f=>[f.source??f.id,f.surface]));
  let repaired=0,initial=0,verified=0;
  for (const face of mesh.faces) {
    const surface = surfaces.get(face.source);
    if (surface?.type!=='torus' || !(surface.R>surface.r)) continue;
    const queue=face.triangles.slice(), done=[];
    initial+=queue.length;
    for(let t=0; t<queue.length; t++) {
      const tri=queue[t], pts=tri.map(i=>stlPoint(mesh.vertices[i]));
      const witness = checkFacet(surface,pts,tolerance);
      if(!witness){done.push(tri);continue;}
      const p=insertion(surface,pts,tolerance,witness), id=mesh.vertices.length;
      mesh.vertices.push(p);repaired++;
      if(queue.length>1000000) throw Error('repair budget exhausted');
      queue.push([tri[0],tri[1],id],[tri[1],tri[2],id],[tri[2],tri[0],id]);
    }
    face.triangles=done;
    verified+=done.length;
  }
  return {initialToroidalFacets:initial,inserted:repaired,verifiedToroidalFacets:verified};
}
module.exports={repair};
