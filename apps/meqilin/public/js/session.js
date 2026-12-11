// 当前登录的员工和他的权限。按钮按权限显示；真正的拦截在后端（requirePerm）。
let me = null;
export const setMe = (u) => { me = u; };
export const getMe = () => me;
export const can = (key) => Boolean(me?.perms?.includes(key));
export const isAdmin = () => me?.role === 'admin';
