// Keyper Windows installer skin. NSIS owns navigation, options and installation.
// The plugin paints the existing Win32 controls; their keyboard and accessibility
// behavior stays with BUTTON / EDIT. Build for the x86 Unicode NSIS host.
#define UNICODE
#define _UNICODE
#define NOMINMAX
#include <windows.h>
#include <commctrl.h>
#include <gdiplus.h>
#include <math.h>
#include <wchar.h>

using namespace Gdiplus;
namespace {
constexpr ARGB paper=0xfffffefa, side=0xfff7f3ed, ink=0xff292524, muted=0xff746d68,
    accent=0xffd64131, border=0xffe6ded6, white=0xffffffff;
constexpr int width=840, height=494, split=486;
enum Step { Setup, Installing, Finish };
enum Kind { Canvas, Primary, Cancel, Browse, Check, EnvStatus, Note, Value, Path, Error, Details, Journal };
HWND host, page, bar;
HFONT editFont;
ULONG_PTR token;
float scale=1;
Step step;
WCHAR version[64], title[160], subtitle[256];
DWORD started;
bool motion;

// NSIS Unicode plug-in stack (top is the first argument).
struct Item { Item *next; WCHAR text[1]; };
struct Args {
    Item **stack;
    void read(WCHAR *dest,int cap) {
        Item *item=*stack;
        if (!item) { dest[0]=0; return; }
        lstrcpynW(dest,item->text,cap);
        *stack=item->next;
        GlobalFree(item);
    }
    int number() {
        WCHAR buf[32]; read(buf,32); return _wtoi(buf);
    }
    HWND window() { return reinterpret_cast<HWND>(number()); }
};

int px(float n){ return int(n*scale+.5f); }
void move(HWND h,int x,int y,int w,int ht) {
    SetWindowPos(h,HWND_TOP,px(float(x)),px(float(y)),px(float(w)),px(float(ht)),SWP_NOACTIVATE);
}
void box(Graphics &g,ARGB c,float x,float y,float w,float h,float r) {
    GraphicsPath path;
    const float d=r*2;
    path.AddArc(x,y,d,d,180,90);
    path.AddArc(x+w-d,y,d,d,270,90);
    path.AddArc(x+w-d,y+h-d,d,d,0,90);
    path.AddArc(x,y+h-d,d,d,90,90);
    path.CloseFigure();
    SolidBrush brush(c);
    g.FillPath(&brush,&path);
}
void line(Graphics &g,ARGB color,float x,float y,float x2,float y2,float w=1) {
    Pen p(color,w);p.SetLineCap(LineCapRound,LineCapRound,DashCapRound);
    g.DrawLine(&p,x,y,x2,y2);
}
void text(Graphics &g,const WCHAR *s,float x,float y,float w,float h,float size,ARGB color,
          bool bold=false,StringAlignment align=StringAlignmentNear,bool path=false) {
    Font font(L"Microsoft YaHei UI",size,bold?FontStyleBold:FontStyleRegular,UnitPixel);
    SolidBrush brush(color);
    StringFormat f;
    f.SetFormatFlags(StringFormatFlagsNoWrap);
    f.SetAlignment(align);f.SetLineAlignment(StringAlignmentCenter);
    f.SetTrimming(path?StringTrimmingEllipsisPath:StringTrimmingEllipsisCharacter);
    g.DrawString(s,-1,&font,RectF(x,y,w,h),&f,&brush);
}
void mark(Graphics &g,float x,float y,float size,bool depth) {
    GraphicsState saved=g.Save();
    g.TranslateTransform(x,y);g.ScaleTransform(size/100,size/100);
    if(depth) {
        g.RotateTransform(-14);
        // A shallow bevel, a warm reflection and the cut in the K.
        for(int i=13;i>0;i--)box(g,Color::MakeARGB(255,BYTE(151+(13-i)*2),39,28),-50-i*.6f,-50.f+i,100,100,23);
        box(g,0xffff9280,-50,-50,100,100,23);
    }
    box(g,accent,-50,-49.5f,100,99.5f,23);
    line(g,white,-21,-25,-21,25,11.5f);
    line(g,white,-9,0,20,-24,11.5f);
    line(g,white,-9,0,20,25,11.5f);
    line(g,white,6,-12,21,-12,4);
    g.Restore(saved);
}
void tick(Graphics &g,float x,float y,ARGB c) {
    line(g,c,x-4,y,x-1,y+3,1.9f);
    line(g,c,x-1,y+3,x+4.5f,y-3,1.9f);
}
float seconds(){return motion?(GetTickCount()-started)*.001f:0;}
void artwork(Graphics &g) {
    SolidBrush bg(side);g.FillRectangle(&bg,split,0,width-split,height);
    line(g,border,486,0,486,height);
    text(g,L"K E Y P E R    /    D E S K T O P",543,33,240,23,11,0xff887367,false,StringAlignmentCenter);
    box(g,accent,565,42,6,6,3);
    const float t=seconds();
    GraphicsState saved=g.Save();
    g.TranslateTransform(663,246);
    Pen ring(Color(0xffe5dcd0),1);
    g.DrawEllipse(&ring,-159,-159,318,318);
    g.DrawEllipse(&ring,-173,-173,346,346);
    g.RotateTransform(t*(step==Installing?21.f:3.4f));
    for(int i=0;i<96;i++){
        line(g,i%8?0xffc5ad98:0xffbc5a43,0,-142,0,i%8?-137.f:-132.f);
        g.RotateTransform(3.75f);
    }
    box(g,accent,154,-5,10,10,5);
    g.Restore(saved);
    float dy=motion?float(sin(t*(step==Installing?3.0:1.25)))*4:0;
    SolidBrush shadow(Color(0x05c14620));
    for(int i=0;i<18;i++)g.FillEllipse(&shadow,571+i*2,346+i,184-i*4,43-i*2);
    mark(g,667,234+dy,157,true);
    for(int i=0,x=512;i<3;i++){
        box(g,i==step?accent:0xffd5c8be,float(x),458,i==step?22.f:7.f,7,3.5f);
        x+=i==step?26:11;
    }
    for(int i=0;i<4;i++)box(g,muted,636.f+7*(i%2),455.f+7*(i/2),6,6,.1f);
    text(g,version,653,447,169,28,12,muted);
    line(g,muted,772,24,783,24,1.4f);
    line(g,muted,804,19,814,29,1.4f);line(g,muted,814,19,804,29,1.4f);
}
void progress(Graphics &g) {
    const int maxPos=int(SendMessage(bar,PBM_GETRANGE,FALSE,0));
    const int now=int(SendMessage(bar,PBM_GETPOS,0,0));
    int percent=maxPos>0?MulDiv(now,100,maxPos):0;
    percent=percent<0?0:percent>100?100:percent;
    WCHAR number[24];wsprintfW(number,L"%d%%",percent);
    text(g,L"安装进度",39,182,200,34,14,ink,true);
    text(g,number,315,178,132,39,25,accent,true,StringAlignmentFar);
    box(g,border,40,229,405,8,4);
    float w=percent*4.05f;
    if(w>0){
        box(g,accent,40,229,w,8,w<8?w/2:4);
        if(w>45 && motion){
            float p=float(fmod(seconds()*140,w+45))-45;
            GraphicsState s=g.Save();
            g.SetClip(RectF(44,229,w-8,8),CombineModeIntersect);
            line(g,0x50ffffff,40+p,233,80+p,233,7);
            g.Restore(s);
        }
    }
}
void canvas(Graphics &g,RECT dirty) {
    if(dirty.right>px(split))artwork(g);
    if(dirty.left>=px(split))return;
    mark(g,53,43,27,false);
    text(g,L"Keyper",72,23,150,38,21,ink,true);
    text(g,title,37,80,413,47,28,ink,true);
    if(step==Setup){
        text(g,L"安装位置",39,174,173,25,14,ink,true);
        text(g,L"需要 600 MB",257,174,190,25,12,muted,false,StringAlignmentFar);
        box(g,border,40,206,406,46,8);box(g,white,41,207,404,44,7);
        line(g,muted,55,225,55,235,1.4f);line(g,muted,55,235,70,235,1.4f);
        line(g,muted,70,235,70,225,1.4f);line(g,muted,70,225,63,225,1.4f);
        line(g,muted,63,225,61,223,1.4f);line(g,muted,61,223,55,223,1.4f);
        line(g,muted,55,223,55,225,1.4f);line(g,muted,55,228,70,228);
        text(g,subtitle,39,270,390,26,14,ink,true);
    }else{
        text(g,subtitle,39,130,410,29,13,muted);
        if(step==Installing)progress(g);
        else{line(g,border,40,179,445,179);line(g,border,40,328,445,328);}
    }
}

// Keep NSIS's list as the single log source. Only read the visible slice; extracting
// an application may add thousands of rows in a few seconds.
namespace journal {
constexpr int visible=5, rowHeight=28, gutter=10, trackHeight=visible*rowHeight;
constexpr int toggleId=0x4b51;
HWND list, toggle, tip;
int first, count, hover, wheel, dragOffset;
bool expanded, follow;
WCHAR full[1024];

int limit(){return count>visible?count-visible:0;}
int clamp(int n){return n<0?0:n>limit()?limit():n;}
int thumbSize(){return count<=visible?trackHeight:MulDiv(trackHeight,visible,count)<22?22:MulDiv(trackHeight,visible,count);}
int thumbY(){return gutter+(limit()?MulDiv(first,trackHeight-thumbSize(),limit()):0);}
void read(int index,WCHAR *buf,int capacity){
    buf[0]=0;
    LVITEMW item={};
    item.pszText=buf;
    item.cchTextMax=capacity;
    SendMessageW(list,LVM_GETITEMTEXTW,index,LPARAM(&item));
}
void clearTip(){
    hover=-1;
    if(tip)SendMessage(tip,TTM_POP,0,0);
}
void scroll(int pos){
    first=clamp(pos);
    follow=first==limit();
    clearTip();
    InvalidateRect(list,nullptr,FALSE);
    InvalidateRect(toggle,nullptr,FALSE);
}
void sync(){
    int n=ListView_GetItemCount(list);
    if(n==count)return;
    count=n;
    if(follow || first>limit()) {
        first=limit();
        clearTip();
    }
    InvalidateRect(list,nullptr,FALSE);
    InvalidateRect(toggle,nullptr,FALSE);
}
void togglePanel(){
    expanded=!expanded;
    clearTip();
    if(expanded)scroll(limit());
    ShowWindow(list,expanded?SW_SHOWNA:SW_HIDE);
    SetWindowTextW(toggle,expanded?L"收起安装明细":L"展开安装明细");
    InvalidateRect(toggle,nullptr,FALSE);
}
void heading(Graphics &g,float w,float h,bool hot){
    for(int i=0;i<3;i++){
        float y=h/2-5+i*5;
        box(g,accent,1,y-1.2f,2.4f,2.4f,1.2f);
        line(g,accent,6,y,15,y,1.6f);
    }
    text(g,L"安装明细",21,0,64,h,13,ink,true);
    WCHAR label[48];
    wsprintfW(label,L"%d",count);
    float pill=18+float(lstrlenW(label))*7;
    box(g,0xfff8eee7,84,h/2-9,pill,18,9);
    text(g,label,84,h/2-1-9,pill,19,11,0xffae4938,true,StringAlignmentCenter);
    if(!follow && expanded)text(g,L"按 End 回到最新",152,0,160,h,11,muted);
    ARGB c=hot?accent:muted;
    text(g,expanded?L"收起":L"展开",w-59,0,38,h,12,c,false,StringAlignmentFar);
    float y=h/2,dy=expanded?2.f:-2.f;
    line(g,c,w-14,y+dy,w-10,y-dy,1.5f);
    line(g,c,w-10,y-dy,w-6,y+dy,1.5f);
    if(GetFocus()==toggle && !(SendMessage(toggle,WM_QUERYUISTATE,0,0)&UISF_HIDEFOCUS))
        line(g,accent,w-49,h-4,w-5,h-4);
}
void draw(Graphics &g,float w,float h){
    box(g,GetFocus()==list?0xffd79785:border,0,0,w,h,11);
    box(g,0xfffcf9f5,1,1,w-2,h-2,10);
    if(!count){
        text(g,L"等待安装记录…",0,0,w,h,13,muted,false,StringAlignmentCenter);
        return;
    }
    int rows=count-first<visible?count-first:visible;
    float right=w-(limit()?19:9);
    if(rows>1)line(g,0xffe2d6cb,23,gutter+14,23,float(gutter+14+(rows-1)*rowHeight),1.2f);
    for(int i=0;i<rows;i++){
        int index=first+i;
        float y=float(gutter+i*rowHeight);
        bool latest=index==count-1;
        if(latest||index==hover)
            box(g,latest?0xfffbe9e1:0xfff2ebe4,9,y+1,right-9,rowHeight-2,6);
        if(latest)box(g,0x24d64131,16,y+7,14,14,7);
        float radius=latest?3.5f:2.8f;
        box(g,latest?accent:0xffb7a497,23-radius,y+14-radius,2*radius,2*radius,radius);
        WCHAR buf[1024];read(index,buf,1024);
        text(g,buf,36,y,right-45,rowHeight,12.5f,latest?0xffac3829:0xff554e48,
             false,StringAlignmentNear,wcschr(buf,L'\\')||wcschr(buf,L'/'));
    }
    if(limit()){
        box(g,0xffeee6dd,w-11,gutter,4,trackHeight,2);
        box(g,dragOffset>=0?accent:0xffc5ac9b,w-11,float(thumbY()),4,float(thumbSize()),2);
    }
}
void init(HWND hwnd){
    list=hwnd;
    count=first=wheel=0;
    dragOffset=hover=-1;
    expanded=follow=true;
    toggle=CreateWindowExW(0,L"BUTTON",L"收起安装明细",WS_CHILD|WS_VISIBLE|WS_TABSTOP|BS_PUSHBUTTON,
        0,0,1,1,page,HMENU(toggleId),GetModuleHandleW(nullptr),nullptr);
    move(toggle,40,270,406,34);
    SetWindowLong(list,GWL_EXSTYLE,GetWindowLong(list,GWL_EXSTYLE)&~(WS_EX_CLIENTEDGE|WS_EX_STATICEDGE));
    SetWindowLong(list,GWL_STYLE,(GetWindowLong(list,GWL_STYLE)&~(WS_BORDER|WS_VSCROLL|WS_HSCROLL))
                                  |WS_TABSTOP|LVS_NOSCROLL|LVS_NOCOLUMNHEADER);
    SetWindowPos(list,HWND_TOP,px(40),px(306),px(406),px(160),SWP_FRAMECHANGED|SWP_SHOWWINDOW|SWP_NOACTIVATE);
    tip=CreateWindowExW(WS_EX_TOPMOST,TOOLTIPS_CLASSW,nullptr,WS_POPUP|TTS_NOPREFIX|TTS_ALWAYSTIP,
        CW_USEDEFAULT,CW_USEDEFAULT,CW_USEDEFAULT,CW_USEDEFAULT,list,nullptr,GetModuleHandleW(nullptr),nullptr);
    if(tip){
        TOOLINFOW tool={sizeof(tool)};
        tool.uFlags=TTF_IDISHWND|TTF_SUBCLASS;
        tool.hwnd=list;tool.uId=UINT_PTR(list);tool.lpszText=full;
        full[0]=0;
        SendMessage(tip,TTM_SETMAXTIPWIDTH,0,px(470));
        SendMessage(tip,TTM_ADDTOOLW,0,LPARAM(&tool));
    }
    sync();
}
LRESULT CALLBACK proc(HWND h,UINT msg,WPARAM wp,LPARAM lp,UINT_PTR id,DWORD_PTR){
    int x=int(short(LOWORD(lp))), y=int(short(HIWORD(lp)));
    switch(msg){
    case WM_NCCALCSIZE: case WM_NCPAINT: return 0;
    case WM_GETDLGCODE: return DLGC_WANTARROWS;
    case WM_MOUSEWHEEL:
        wheel+=GET_WHEEL_DELTA_WPARAM(wp);
        scroll(first-3*(wheel/WHEEL_DELTA));wheel%=WHEEL_DELTA;return 0;
    case WM_KEYDOWN:
        switch(wp){
        case VK_HOME:scroll(0);return 0;
        case VK_END:scroll(limit());return 0;
        case VK_UP:scroll(first-1);return 0;
        case VK_DOWN:scroll(first+1);return 0;
        case VK_PRIOR:scroll(first-visible);return 0;
        case VK_NEXT:scroll(first+visible);return 0;
        }
        break;
    case WM_LBUTTONDOWN:
        SetFocus(h);
        if(limit()&&x>=px(388)){
            int p=int(y/scale);
            if(p<thumbY())scroll(first-visible);
            else if(p>thumbY()+thumbSize())scroll(first+visible);
            else{dragOffset=p-thumbY();SetCapture(h);}
        }
        return 0;
    case WM_LBUTTONUP:
        if(GetCapture()==h)ReleaseCapture();
        return 0;
    case WM_CAPTURECHANGED:
        dragOffset=-1;InvalidateRect(h,nullptr,FALSE);break;
    case WM_MOUSEMOVE:{
        if(dragOffset>=0){
            scroll(MulDiv(int(y/scale)-gutter-dragOffset,limit(),trackHeight-thumbSize()));
            return 0;
        }
        int row=int(y/scale)-gutter;
        int index=(row>=0&&row<trackHeight&&x<px(388))?first+row/rowHeight:-1;
        if(index>=count)index=-1;
        if(index!=hover){
            clearTip();hover=index;
            TRACKMOUSEEVENT track={sizeof(track),TME_LEAVE,h,0};TrackMouseEvent(&track);
            full[0]=0;
            if(hover>=0)read(hover,full,1024);
            TOOLINFOW tool={sizeof(tool)};tool.uFlags=TTF_IDISHWND;tool.hwnd=h;
            tool.uId=UINT_PTR(h);tool.lpszText=full;
            if(tip)SendMessageW(tip,TTM_UPDATETIPTEXTW,0,LPARAM(&tool));
            InvalidateRect(h,nullptr,FALSE);
        }
        break;
    }
    case WM_MOUSELEAVE:
        clearTip();InvalidateRect(h,nullptr,FALSE);break;
    case LVM_ENSUREVISIBLE:
        // NSIS follows appended items. Don't interrupt a user reading older entries.
        return TRUE;
    case WM_NCDESTROY:
        RemoveWindowSubclass(h,proc,id);list=toggle=tip=nullptr;break;
    }
    return DefSubclassProc(h,msg,wp,lp);
}
} // namespace journal

void control(Graphics &g,HWND h,Kind kind,float w,float ht) {
    if(kind==Journal){journal::draw(g,w,ht);return;}
    WCHAR buf[1024];GetWindowTextW(h,buf,1024);
    bool hover=GetPropW(h,L"KeyperHover")!=nullptr;
    if(kind==Details){journal::heading(g,w,ht,hover);return;}
    bool focus=GetFocus()==h && !(SendMessage(h,WM_QUERYUISTATE,0,0)&UISF_HIDEFOCUS);
    bool pressed=(SendMessage(h,BM_GETSTATE,0,0)&BST_PUSHED)!=0;
    if(kind==Check){
        bool on=SendMessage(h,BM_GETCHECK,0,0)==BST_CHECKED;
        box(g,on||hover||focus?accent:0xffbfb6af,1,ht/2-8,16,16,4);
        if(on)tick(g,9,ht/2,white);
        else box(g,white,2,ht/2-7,14,14,3);
        text(g,buf,25,0,w-25,ht,13,focus?accent:ink);
    }else if(kind==EnvStatus || kind==Error){
        box(g,kind==Error?accent:0xff209465,1,ht/2-8,16,16,8);
        if(kind==Error)text(g,L"!",0,0,18,ht,12,white,true,StringAlignmentCenter);
        else tick(g,9,ht/2,white);
        text(g,buf,24,0,w-25,ht,13,hover||focus||kind==Error?accent:muted);
    }else if(kind==Primary || kind==Browse || kind==Cancel){
        bool primary=kind==Primary,compact=kind==Browse;
        ARGB fill=primary?(pressed?0xffac2f23:hover?0xffe04c39:accent)
                    :compact?(hover?0xfff6dbd3:0xfffaede9):border;
        box(g,fill,0,0,w,ht,7);
        if(kind==Cancel)box(g,hover?side:white,1,1,w-2,ht-2,6);
        text(g,buf,0,pressed?1.f:0.f,w-(primary?24:0),ht,primary?15.f:13.f,
             primary?white:compact?accent:ink,primary,StringAlignmentCenter);
        if(primary){
            float x=w/2+float(lstrlenW(buf))*7.5f+5+(hover?3:0),y=ht/2;
            line(g,white,x,y,x+14,y,1.6f);line(g,white,x+8,y-6,x+14,y,1.6f);line(g,white,x+8,y+6,x+14,y,1.6f);
        }
    }else{
        text(g,buf,0,0,w,ht,13,kind==Note?muted:ink,false,
             kind==Value?StringAlignmentFar:StringAlignmentNear,kind==Path);
    }
    if(focus)line(g,kind==Primary?white:accent,8,ht-3,w-8,ht-3);
}
void paint(HWND h,Kind kind) {
    PAINTSTRUCT ps;HDC dc=BeginPaint(h,&ps);
    RECT r=ps.rcPaint,client;GetClientRect(h,&client);
    int w=r.right-r.left,ht=r.bottom-r.top;
    if(w>0&&ht>0){
        HDC back=CreateCompatibleDC(dc);
        HBITMAP bmp=CreateCompatibleBitmap(dc,w,ht);
        HGDIOBJ old=SelectObject(back,bmp);
        {
            Graphics g(back);
            g.Clear(Color(kind==Browse?white:paper));
            g.SetSmoothingMode(SmoothingModeAntiAlias);
            g.SetTextRenderingHint(TextRenderingHintClearTypeGridFit);
            g.TranslateTransform(-float(r.left),-float(r.top));
            g.ScaleTransform(scale,scale);
            if(kind==Canvas)canvas(g,r);
            else control(g,h,kind,client.right/scale,client.bottom/scale);
        }
        BitBlt(dc,r.left,r.top,w,ht,back,0,0,SRCCOPY);
        SelectObject(back,old);DeleteObject(bmp);DeleteDC(back);
    }
    EndPaint(h,&ps);
}

constexpr UINT_PTR anim=0x4b50;
constexpr UINT layout=WM_APP+743;
void confirmAbort(){
    if(MessageBoxW(host,L"安装尚未完成，确定要中断安装吗？",L"Keyper 安装",
        MB_ICONWARNING|MB_YESNO|MB_DEFBUTTON2)!=IDYES)return;
    // NSIS 安装期间默认禁用取消按钮；启用后投递点击通知，走原生 Abort 流程。
    HWND cancel=GetDlgItem(host,IDCANCEL);
    if(!cancel)return;
    EnableWindow(cancel,TRUE);
    PostMessage(host,WM_COMMAND,MAKEWPARAM(IDCANCEL,BN_CLICKED),LPARAM(cancel));
}
LRESULT CALLBACK hostProc(HWND h,UINT msg,WPARAM wp,LPARAM lp,UINT_PTR id,DWORD_PTR){
    if(msg==WM_CLOSE && step==Installing){confirmAbort();return 0;}
    if(msg==WM_NCDESTROY)RemoveWindowSubclass(h,hostProc,id);
    return DefSubclassProc(h,msg,wp,lp);
}
void placeButtons(){
    // MUI re-shows the header and branding controls on every page change.
    const int chrome[]={1034,1035,1036,1037,1038,1039,1044,1045,1046,1028,1256};
    for(int id:chrome){
        HWND h=GetDlgItem(host,id);
        if(h)SetWindowPos(h,nullptr,-1200,-900,1,1,SWP_NOZORDER|SWP_NOACTIVATE|SWP_HIDEWINDOW);
    }
    HWND next=GetDlgItem(host,IDOK),cancel=GetDlgItem(host,IDCANCEL);
    // NSIS still manages the enabled state, default button, and Cancel confirmation.
    move(GetDlgItem(host,3),-180,0,1,1);
    if(step==Installing){
        move(next,-180,0,1,1);
        move(cancel,-180,0,1,1);
    }else{
        move(next,40,410,step==Setup?300:406,48);
        if(step==Setup)move(cancel,351,410,95,48);
        else move(cancel,-180,0,1,1);
    }
}
LRESULT CALLBACK skinProc(HWND h,UINT msg,WPARAM wp,LPARAM lp,UINT_PTR id,DWORD_PTR data){
    Kind kind=Kind(data);
    if(msg==WM_NCDESTROY){
        if(kind==Canvas)KillTimer(h,anim);
        RemovePropW(h,L"KeyperHover");
        RemoveWindowSubclass(h,skinProc,id);
        return DefSubclassProc(h,msg,wp,lp);
    }
    if(msg==WM_PAINT){paint(h,kind);return 0;}
    if(msg==WM_ERASEBKGND)return 1;
    if(kind==Canvas){
        if(step==Installing && h==page && journal::list){
            if(msg==WM_COMMAND && HWND(lp)==journal::toggle && HIWORD(wp)==BN_CLICKED){
                journal::togglePanel();return 0;
            }
            if(msg==WM_MOUSEWHEEL && journal::expanded)
                return SendMessage(journal::list,msg,wp,lp);
        }
        if(msg==layout && h==page){placeButtons();return 0;}
        if(msg==WM_WINDOWPOSCHANGING){
            auto pos=reinterpret_cast<WINDOWPOS*>(lp);
            pos->x=pos->y=0;pos->cx=px(width);pos->cy=px(height);
        }
        if(msg==WM_SHOWWINDOW&&wp)PostMessage(h,layout,0,0);
        if(msg==WM_TIMER&&wp==anim){
            if(IsIconic(host)||!IsWindowVisible(h))return 0;
            RECT right={px(split),px(57),px(width),px(435)};
            if(motion)InvalidateRect(h,&right,FALSE);
            if(step==Installing){
                if(journal::list)journal::sync();
                RECT left={px(33),px(170),px(452),px(246)};
                InvalidateRect(h,&left,FALSE);
            }
            return 0;
        }
        if(msg==WM_LBUTTONDOWN){
            int x=LOWORD(lp),y=HIWORD(lp);
            if(y<px(47)&&x>px(793)){
                if(step==Installing)confirmAbort();
                else PostMessage(host,WM_CLOSE,0,0);
            }else if(y<px(47)&&x>px(758))ShowWindow(host,SW_MINIMIZE);
            else if(y<px(78)){
                ReleaseCapture();
                SendMessage(host,WM_NCLBUTTONDOWN,HTCAPTION,GetMessagePos());
            }
            return 0;
        }
        if(msg==WM_CTLCOLOREDIT){
            SetTextColor(HDC(wp),RGB(41,37,36));SetBkColor(HDC(wp),RGB(255,255,255));
            return LRESULT(GetStockObject(WHITE_BRUSH));
        }
    }else{
        if(kind==Journal && msg!=WM_SETFOCUS && msg!=WM_KILLFOCUS)
            return DefSubclassProc(h,msg,wp,lp);
        if(msg==WM_MOUSEMOVE && !GetPropW(h,L"KeyperHover")){
            TRACKMOUSEEVENT request={sizeof(request),TME_LEAVE,h,0};
            TrackMouseEvent(&request);SetPropW(h,L"KeyperHover",HANDLE(1));
            InvalidateRect(h,nullptr,FALSE);
        }
        if(msg==WM_MOUSELEAVE){RemovePropW(h,L"KeyperHover");InvalidateRect(h,nullptr,FALSE);}
        if(msg==WM_SETCURSOR && kind!=Value && kind!=Path && kind!=Note){
            SetCursor(LoadCursor(nullptr,IDC_HAND));return TRUE;
        }
        if(msg==BM_SETCHECK||msg==BM_SETSTATE||msg==WM_SETTEXT||msg==WM_KILLFOCUS||
           msg==WM_SETFOCUS||msg==WM_ENABLE||msg==WM_UPDATEUISTATE)
            InvalidateRect(h,nullptr,FALSE);
    }
    return DefSubclassProc(h,msg,wp,lp);
}
void attach(HWND h,Kind kind){
    SetWindowSubclass(h,skinProc,1,DWORD_PTR(kind));
    InvalidateRect(h,nullptr,FALSE);
}
void init(){
    GdiplusStartupInput input;GdiplusStartup(&token,&input,nullptr);
    HDC dc=GetDC(host);scale=GetDeviceCaps(dc,LOGPIXELSX)/96.f;ReleaseDC(host,dc);
    MONITORINFO monitor={sizeof(monitor)};
    GetMonitorInfo(MonitorFromWindow(host,MONITOR_DEFAULTTONEAREST),&monitor);
    RECT work=monitor.rcWork;
    int w=work.right-work.left,h=work.bottom-work.top;
    if(px(width)>w-16)scale=(w-16)/float(width);
    if(px(height)>h-16)scale=(h-16)/float(height);
    BOOL animEnabled=TRUE;
    SystemParametersInfo(SPI_GETCLIENTAREAANIMATION,0,&animEnabled,0);
    motion=animEnabled!=FALSE;
    editFont=CreateFontW(-px(12),0,0,0,FW_NORMAL,FALSE,FALSE,FALSE,DEFAULT_CHARSET,0,0,
        CLEARTYPE_QUALITY,0,L"Segoe UI");
    LONG style=GetWindowLong(host,GWL_STYLE);
    SetWindowLong(host,GWL_STYLE,(style&~(WS_CAPTION|WS_THICKFRAME))|WS_MINIMIZEBOX|WS_CLIPCHILDREN);
    SetWindowLong(host,GWL_EXSTYLE,GetWindowLong(host,GWL_EXSTYLE)&~(WS_EX_DLGMODALFRAME|WS_EX_CLIENTEDGE));
    SetWindowPos(host,nullptr,work.left+(w-px(width))/2,work.top+(h-px(height))/2,
        px(width),px(height),SWP_FRAMECHANGED|SWP_NOZORDER|SWP_NOACTIVATE);
    HRGN shape=CreateRoundRectRgn(0,0,px(width)+1,px(height)+1,px(27),px(27));
    if(!SetWindowRgn(host,shape,TRUE))DeleteObject(shape);
    SetWindowTextW(host,L"Keyper 安装");
    SetWindowSubclass(host,hostProc,3,0);
    attach(GetDlgItem(host,IDOK),Primary);
    attach(GetDlgItem(host,IDCANCEL),Cancel);
    started=GetTickCount();
}
} // namespace

// /NOUNLOAD keeps subclass procedures available until the NSIS UI is destroyed.
#define EXPORT(name) extern "C" __declspec(dllexport) void __cdecl name(HWND parent,int,WCHAR*,Item **top,void*)
EXPORT(Page){
    Args args{top};
    host=parent;page=args.window();step=Step(args.number());
    args.read(version,64);args.read(title,160);args.read(subtitle,256);
    if(!token)init();
    HWND placeholder=GetDlgItem(host,1018);
    if(placeholder)move(placeholder,0,0,width,height);
    SetWindowLong(page,GWL_STYLE,GetWindowLong(page,GWL_STYLE)|WS_CLIPSIBLINGS|WS_CLIPCHILDREN);
    move(page,0,0,width,height);
    if(step==Installing){
        bar=GetDlgItem(page,1004);
        move(bar,-200,0,1,1); // retain the native progress range and position
        HWND status=GetDlgItem(page,1006),details=GetDlgItem(page,1027);
        move(status,40,242,406,24);attach(status,Path);
        HWND list=GetDlgItem(page,1016);
        if(list){
            if(details)ShowWindow(details,SW_HIDE);
            SetWindowSubclass(list,journal::proc,2,0);
            journal::init(list);
            attach(journal::toggle,Details);
            attach(list,Journal);
        }
    }
    attach(page,Canvas);
    placeButtons();
    PostMessage(page,layout,0,0);
    if(motion||step==Installing)SetTimer(page,anim,step==Installing?40:80,nullptr);
}
EXPORT(Bind){
    Args args{top};
    HWND h=args.window();WCHAR type[30];args.read(type,30);
    int x=args.number(),y=args.number(),w=args.number(),ht=args.number();
    move(h,x,y,w,ht);
    if(!lstrcmpW(type,L"edit")){
        SendMessage(h,WM_SETFONT,WPARAM(editFont),TRUE);
        return;
    }
    const struct { const WCHAR *name; Kind kind; } kinds[]={
        {L"check",Check},{L"browse",Browse},{L"status",EnvStatus},{L"error",Error},
        {L"note",Note},{L"value",Value},{L"path",Path}
    };
    for(auto &k:kinds)if(!lstrcmpW(type,k.name)){attach(h,k.kind);break;}
}
