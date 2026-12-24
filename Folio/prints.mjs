// Original geometric plates. All coordinates use a 4:5 artboard, matching Proof.frame.
const palettes = [
  ['Vermilion, graphite, linen', '#f3e9cf','#e94821','#222525','#e8aa37'],
  ['Ultramarine, sky, lemon', '#cddfdc','#144eab','#112e59','#ffd843'],
  ['Juniper, blush, papaya', '#f6ccbb','#00685e','#172f33','#fc6c36'],
  ['Ink, apricot, butter', '#232128','#fc9b5e','#ffe4a0','#a3cbd2'],
  ['Aubergine, rose, cream','#f2e1c9','#7c2e4f','#3b2336','#e88c8c'],
  ['Lichen, pine, ochre','#e0e1b6','#557654','#113c37','#e4a536'],
  ['Blue, coral, parchment','#f8e8cf','#2b54ac','#262242','#f36352'],
  ['Charcoal, tomato, mist','#d3dbda','#282b30','#e74229','#f6eed9']
]
const series=['Orbit','Tide','Fold']
const titles=['Solar return','Soundings','Counterform','Night crossing','Brackish','Aster','Perihelion','Silt','Threshold','Two moons','Shoal','Parallax','Slow eclipse','Inlet','Wing study','Red shift','Offshore','Exchange','First light','Low water','Turnover','Almanac','Estuary','Open interval']
const descriptions=[
 ['A dark disc crosses a field of concentric rings. The offset between their centers gives the impression of a slow drift.','Two centers pull the eye in opposite directions. The outer circles continue beyond the edge of the sheet.'],
 ['A series of crests travels across the paper. Each line picks up a different part of the same underlying wave.','Overlapping swells divide the surface into bands. A small change in frequency brings the horizon into view.'],
 ['Alternating planes double back on themselves. Each fold carries a thin strip of the color underneath.','A flat ribbon changes direction in equal steps. The ink shifts at each turn to suggest a crease in the paper.']
]
const spec = id => {
 const i=id-1
 return { index: i%3, palette: (i+2*Math.floor(i/8))%8 }
}
export const prints=titles.map((title,i)=>{
 const id=i+1, { index,palette }=spec(id)
 return { id,number:String(id).padStart(2,'0'),title,series:series[index],image:'/art/'+id+'.svg',note:descriptions[index][i%2],inks:palettes[palette][0] }
})
export const names=new Map(prints.map(p=>[p.id,p.title]))
export function art(id){
 const { index,palette }=spec(id)
 const [,paper,a,b,c]=palettes[palette]
 const k=Math.floor((id-1)/3)
 const circle=(x,y,r,fill)=>'<circle cx="'+x+'" cy="'+y+'" r="'+r+'" fill="'+fill+'"/>'
 const path=(d,fill)=>'<path d="'+d+'" fill="'+fill+'"/>'
 let ink=''
 if(index===0){
   const x=240+(k%3-1)*25,y=255+(k%4)*35
   for(let j=0;j<13;j++)ink+=circle(x,y,265-j*18,j%2?paper:a)
   ink+=circle(155+((k*97)%180),385-(k%4)*52,111,b)
   ink+=circle(352-(k*38)%210,112+k*17,39,c)
   ink='<g transform="rotate('+k*24+' 240 300)">'+ink+'</g>'
 }else if(index===1){
   ink=circle(115+((k*93+151)%240),160+k%4*20,96,c)
   for(let j=0;j<38;j++){
    const y=205+j*13
    let d='M-4 670'
    for(let x=-4;x<=485;x+=8){
      const h=y+(57+k*4)*Math.sin(x/(83+k*6)-j*.087+k*1.18)+21*Math.cos(x/49+j*.14)
      d+='L'+x+' '+Math.round(h)
    }
    ink+=path(d+'L490 680Z',j%2===0?(j<17?a:b):paper)
   }
 }else{
   for(let j=12;j>=0;j--){
    const x=j*41-20,y=k%2?120:52
    ink+=path('M'+x+' '+y+'l-114 240 114 240h44l-114 -240 114 -240Z',j%2?a:b)
    ink+=path('M'+x+' '+y+'l-114 240h44l114 -240Z',j%3===0?paper:c)
   }
   ink='<g transform="rotate('+(k%4*45-23)+' 240 300)">'+ink+'</g>'
 }
 return '<svg xmlns="http://www.w3.org/2000/svg" width="480" height="600" viewBox="0 0 480 600"><rect width="480" height="600" fill="'+paper+'"/>'+ink+'</svg>'
}
